// Team schedule engine. Pure functions: the official schedule is computed from
// crew rotations and fixed weekly patterns, then published exceptions are
// applied per position. See docs/team-v2-design.md §3.
import { addDays, diffDays, parse } from "./dates.js";

/** @typedef {'morning'|'afternoon'|'night'} Slot */
/** @typedef {{id: string, name: string, role: 'worker'|'manager', active?: boolean}} Employee */
/** @typedef {{employeeId: string, from?: string, to?: string}} Membership */
/** @typedef {{from: string, anchor: string}} Rotation First day of "morning" in the 16-day cycle, effective from `from`. */
/** @typedef {{id: string, name: string, members: Membership[], rotations: Rotation[]}} Crew */
/** @typedef {{employeeId: string, weekdays: number[], slot: Slot, start: string, end: string, workHolidays?: boolean, from?: string, to?: string}} FixedPattern Not part of a crew; absence needs no cover. */
/** @typedef {{date: string, slot: Slot, owner: string, filledBy: string|null, reason?: string, start?: string, end?: string}} Assignment Published exception for one position. */
/** @typedef {{date: string, employeeId: string, start: string, end: string, slot?: Slot, note?: string}} Extra Shift outside the roster (special). */
/** @typedef {{date: string, employeeId: string, type: string, start?: string, end?: string}} ManualDay A manager set this employee's day by hand; it is exactly that, nothing inferred. */
/** @typedef {{hours: Record<string, string[]>, employees: Employee[], crews: Crew[], fixed: FixedPattern[], assignments: Assignment[], extras: Extra[], days?: ManualDay[], isHoliday?: (day: string) => boolean}} Team */

export const SLOTS = /** @type {Slot[]} */ (["morning", "afternoon", "night"]);
/**
 * The team's 16-day cycle, day by day from the anchor, as in the team's
 * attendance sheet: 4 mornings, 3 afternoons, 4 nights, 1 afternoon, 4 off.
 * Crews four days apart always cover each slot exactly once.
 */
export const CYCLE = [
  "morning",
  "morning",
  "morning",
  "morning",
  "afternoon",
  "afternoon",
  "afternoon",
  "night",
  "night",
  "night",
  "night",
  "afternoon",
  "off",
  "off",
  "off",
  "off",
];
const HOUR = 3600000;
export const LIMITS = { maxContinuousHours: 12, minRestHours: 8 };
/** Absence reasons that make the employee unavailable all day (a swap does not). */
// "away" is how the server masks the reason for employees not involved.
export const AWAY = new Set(["vacation", "sick", "reserve", "away"]);

const inRange = (day, from, to) => (!from || day >= from) && (!to || day <= to);
export const positionKey = (date, slot, owner) => `${date}|${slot}|${owner}`;

/** Rotation slots each day type works. */
export const DAY_SLOTS = {
  morning: ["morning"],
  afternoon: ["afternoon"],
  night: ["night"],
  morningAfternoon: ["morning", "afternoon"],
  afternoonNight: ["afternoon", "night"],
  off: [],
  special: [],
  absent: [],
};

/** Hours of a day type: as set by managers, else spanning its slots. */
export function typeHours(team, type) {
  if (team.hours[type]) return team.hours[type];
  const slots = DAY_SLOTS[type] || [];
  return slots.length
    ? [team.hours[slots[0]][0], team.hours[slots[slots.length - 1]][1]]
    : ["", ""];
}

const indexes = new WeakMap();
function index(team) {
  let found = indexes.get(team);
  if (!found) {
    found = {
      assignments: new Map(
        team.assignments.map((a) => [positionKey(a.date, a.slot, a.owner), a]),
      ),
      employees: new Map(team.employees.map((e) => [e.id, e])),
      days: new Map(
        (team.days || []).map((d) => [`${d.date}|${d.employeeId}`, d]),
      ),
    };
    indexes.set(team, found);
  }
  return found;
}
export const employeeName = (team, id) =>
  index(team).employees.get(id)?.name || "";
/** The manager's manual setting for an employee's day, if any. */
export const manualDay = (team, id, day) =>
  index(team).days.get(`${day}|${id}`) || null;

/** A crew's display name: called "משמרת" in the app ("צוות 1" → "משמרת 1"). */
export const crewLabel = (crew) =>
  crew ? crew.name.replace(/^צוות(?=\s|$)/, "משמרת") : "";

/** The crew an employee belongs to on a day, or null. */
export function crewOf(team, id, day) {
  return (
    team.crews.find((c) =>
      c.members.some((m) => m.employeeId === id && inRange(day, m.from, m.to)),
    ) || null
  );
}

/** Rotation slot of a crew on a day, or null before its first rotation. */
export function crewSlot(crew, day) {
  let current = null;
  for (const r of crew.rotations)
    if (r.from <= day && (!current || r.from >= current.from)) current = r;
  if (!current) return null;
  const i = ((diffDays(day, current.anchor) % 16) + 16) % 16;
  return CYCLE[i];
}

function interval(day, start, end) {
  const startAt = new Date(`${day}T${start}:00`);
  const endAt = new Date(`${end <= start ? addDays(day, 1) : day}T${end}:00`);
  return { startAt, endAt, overnight: end <= start };
}

/** Rostered positions on a day, before published exceptions. */
function rostered(team, day) {
  const result = [];
  for (const crew of team.crews) {
    const slot = crewSlot(crew, day);
    if (!slot || slot === "off") continue;
    for (const m of crew.members)
      if (inRange(day, m.from, m.to))
        result.push({
          slot,
          owner: m.employeeId,
          crewId: crew.id,
          needsCover: true,
          defaults: team.hours[slot],
        });
  }
  const weekday = parse(day).getDay();
  for (const f of team.fixed)
    if (
      inRange(day, f.from, f.to) &&
      f.weekdays.includes(weekday) &&
      (f.workHolidays || !team.isHoliday?.(day))
    )
      result.push({
        slot: f.slot,
        owner: f.employeeId,
        crewId: null,
        needsCover: false,
        defaults: [f.start, f.end],
      });
  return result;
}

/**
 * Official positions on a day. status: regular | covered | vacant (needs a
 * backup) | absent (no cover needed, e.g. a fixed-pattern employee).
 */
export function positions(team, day) {
  const { assignments, days } = index(team);
  const list = rostered(team, day).map((p) => {
    const key = positionKey(day, p.slot, p.owner),
      a = assignments.get(key);
    // A manual day overrides the rotation for this employee only: they work
    // their slot or they don't. Nobody is assumed to cover them.
    const manual = days.get(`${day}|${p.owner}`);
    if (manual) {
      const works = DAY_SLOTS[manual.type]?.includes(p.slot);
      return {
        key,
        day,
        slot: p.slot,
        owner: p.owner,
        crewId: p.crewId,
        needsCover: false,
        filledBy: works ? p.owner : null,
        reason: "",
        status: works ? "regular" : "absent",
        start: p.defaults[0],
        end: p.defaults[1],
        customHours: false,
        manual: true,
        ...interval(day, p.defaults[0], p.defaults[1]),
      };
    }
    const filledBy = a ? a.filledBy : p.owner;
    const start = a?.start || p.defaults[0],
      end = a?.end || p.defaults[1];
    return {
      key,
      day,
      slot: p.slot,
      owner: p.owner,
      crewId: p.crewId,
      needsCover: p.needsCover,
      filledBy,
      reason: a?.reason || "",
      status:
        filledBy === p.owner
          ? "regular"
          : filledBy
            ? "covered"
            : p.needsCover
              ? "vacant"
              : "absent",
      start,
      end,
      customHours: start !== p.defaults[0] || end !== p.defaults[1],
      manual: false,
      ...interval(day, start, end),
    };
  });
  // Manual days in slots outside the employee's own roster: just listed there.
  for (const m of days.values()) {
    if (m.date !== day) continue;
    for (const slot of DAY_SLOTS[m.type] || []) {
      if (list.some((p) => p.owner === m.employeeId && p.slot === slot))
        continue;
      const [start, end] = team.hours[slot];
      list.push({
        key: `manual|${day}|${slot}|${m.employeeId}`,
        day,
        slot,
        owner: m.employeeId,
        crewId: null,
        needsCover: false,
        filledBy: m.employeeId,
        reason: "",
        status: "manual",
        start,
        end,
        customHours: false,
        manual: true,
        ...interval(day, start, end),
      });
    }
  }
  return list;
}

/** Published exceptions whose position no longer exists (e.g. rotation moved). */
export function orphans(team, from, to) {
  const live = new Set();
  for (let day = from; day <= to; day = addDays(day, 1))
    for (const p of positions(team, day)) live.add(p.key);
  return team.assignments.filter(
    (a) =>
      a.date >= from &&
      a.date <= to &&
      !live.has(positionKey(a.date, a.slot, a.owner)),
  );
}

export function dayRoster(team, day) {
  const list = positions(team, day);
  const resting = [];
  for (const crew of team.crews)
    if (crewSlot(crew, day) === "off")
      for (const m of crew.members)
        if (inRange(day, m.from, m.to)) resting.push(m.employeeId);
  return {
    day,
    slots: Object.fromEntries(
      SLOTS.map((slot) => [
        slot,
        // Someone whose day was set by hand is listed where they work, not
        // as "not working" under their original slot.
        list.filter(
          (p) => p.slot === slot && !(p.manual && p.status === "absent"),
        ),
      ]),
    ),
    extras: [
      ...team.extras
        .filter((e) => e.date === day)
        .map((e) => ({ ...e, ...interval(day, e.start, e.end) })),
      // Manual days with custom hours.
      ...(team.days || [])
        .filter((d) => d.date === day && d.type === "special")
        .map((d) => ({
          id: null,
          manual: true,
          date: day,
          employeeId: d.employeeId,
          start: d.start,
          end: d.end,
          note: "",
          ...interval(day, d.start, d.end),
        })),
    ],
    resting,
  };
}

/** Everything one employee works on a day, including cover and extras. */
export function employeeShifts(team, id, day) {
  const shifts = [],
    absences = [];
  for (const p of positions(team, day)) {
    if (p.filledBy === id)
      shifts.push({
        ...p,
        special: false,
        note: "",
        covering: p.owner === id ? null : p.owner,
      });
    else if (p.owner === id) absences.push(p);
  }
  for (const e of team.extras)
    if (e.date === day && e.employeeId === id)
      shifts.push({
        key: `extra|${day}|${id}|${e.start}`,
        day,
        slot: e.slot || null,
        // An extra in a rotation slot counts as that slot; without one it is
        // a special shift.
        special: !e.slot,
        reason: "",
        start: e.start,
        end: e.end,
        note: e.note || "",
        covering: null,
        customHours:
          !e.slot ||
          e.start !== team.hours[e.slot]?.[0] ||
          e.end !== team.hours[e.slot]?.[1],
        ...interval(day, e.start, e.end),
      });
  shifts.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  return { shifts, absences };
}

/** The employee's own rostered slot before exceptions, or "off". */
export function baseSlot(team, id, day) {
  return rostered(team, day).find((p) => p.owner === id)?.slot || "off";
}

/**
 * Day summary shaped like schedule.dayInfo(), so the existing calendar,
 * widgets, reminders and share code can render team data unchanged.
 */
export function employeeDay(team, id, day) {
  const base = baseSlot(team, id, day);
  // Set by hand: exactly what the manager chose.
  const manual = manualDay(team, id, day);
  if (manual) {
    const type = manual.type,
      work = type !== "off" && type !== "absent";
    const [start, end] = !work
      ? ["", ""]
      : type === "special"
        ? [manual.start, manual.end]
        : typeHours(team, type);
    return {
      day,
      base,
      type,
      work,
      start,
      end,
      hours: work ? `${start}–${end}` : "ללא משמרת",
      overnight: work && end <= start,
      customHours: false,
      typeChanged: type !== base,
      changed: true,
      note: "",
      shifts: [],
      absences: [],
      // A manual day picked as someone's backup records whom it covers.
      covering: manual.covers ? [manual.covers] : [],
      absent: type === "absent",
      manual: true,
    };
  }
  const { shifts, absences } = employeeShifts(team, id, day);
  const slots = new Set(shifts.map((s) => s.slot));
  // Missing a rostered shift (not by swapping it away) is an absence; a day
  // off is only the rotation's rest.
  const away = absences.some((p) => p.reason !== "swap");
  const type = !shifts.length
    ? away
      ? "absent"
      : "off"
    : shifts.some((s) => s.special)
      ? "special"
      : slots.has("morning") && slots.has("afternoon")
        ? "morningAfternoon"
        : slots.has("afternoon") && slots.has("night")
          ? "afternoonNight"
          : shifts[0].slot;
  const work = shifts.length > 0,
    first = shifts[0],
    last = shifts[shifts.length - 1];
  const customHours = shifts.some((s) => s.customHours);
  // Doubles show the hours managers set for them, unless edited per shift.
  const doubleHours =
    !customHours &&
    (type === "morningAfternoon" || type === "afternoonNight") &&
    team.hours[type];
  const start = !work ? "" : doubleHours ? doubleHours[0] : first.start,
    end = !work ? "" : doubleHours ? doubleHours[1] : last.end;
  return {
    day,
    base,
    type,
    work,
    start,
    end,
    hours: work ? `${start}–${end}` : "ללא משמרת",
    overnight: work && (doubleHours ? end <= start : last.overnight),
    customHours,
    typeChanged: type !== base,
    changed: type !== base || customHours,
    note: "",
    shifts,
    absences,
    // Backing up is only for someone absent: a swapped shift is not a backup.
    covering: shifts
      .filter((s) => s.covering && s.reason !== "swap")
      .map((s) => s.covering),
    absent: away,
    manual: false,
  };
}

/** Positions with nobody filling them that need a backup. */
export function vacancies(team, from, to) {
  const result = [];
  for (let day = from; day <= to; day = addDays(day, 1))
    for (const p of positions(team, day))
      if (p.status === "vacant") result.push(p);
  return result;
}

function groups(team, day) {
  const bySlot = new Map();
  for (const p of positions(team, day)) {
    const g = bySlot.get(p.slot) || {
      day,
      slot: p.slot,
      startAt: p.startAt,
      endAt: p.endAt,
      positions: [],
    };
    if (p.startAt < g.startAt) g.startAt = p.startAt;
    if (p.endAt > g.endAt) g.endAt = p.endAt;
    g.positions.push(p);
    bySlot.set(p.slot, g);
  }
  return [...bySlot.values()];
}

/**
 * Shifts running now (several may overlap, e.g. a fixed morning employee
 * alongside the morning crew) and the next shift to start.
 */
export function nowAndNext(team, now = new Date()) {
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const all = [-1, 0, 1, 2].flatMap((n) => groups(team, addDays(today, n)));
  all.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  return {
    current: all.filter((g) => g.startAt <= now && now < g.endAt),
    next: all.find((g) => g.startAt > now) || null,
  };
}

function busy(team, id, day) {
  return [-1, 0, 1].flatMap((n) =>
    employeeShifts(team, id, addDays(day, n)).shifts.map((s) => ({
      startAt: s.startAt,
      endAt: s.endAt,
    })),
  );
}

/**
 * Backup candidates for a position, best first.
 * kind: free | double (adjacent to own shift) | shortRest | unavailable
 */
export function backupCandidates(team, position, lookbackDays = 60) {
  const target = { startAt: position.startAt, endAt: position.endAt };
  const since = addDays(position.day, -lookbackDays);
  const backups = new Map();
  for (const a of team.assignments)
    if (
      a.filledBy &&
      a.filledBy !== a.owner &&
      a.date >= since &&
      a.date < position.day
    )
      backups.set(a.filledBy, (backups.get(a.filledBy) || 0) + 1);
  const order = { free: 0, double: 1, shortRest: 2, unavailable: 3 };
  return team.employees
    .filter((e) => e.active !== false && e.id !== position.owner)
    .map((e) => {
      const { absences } = employeeShifts(team, e.id, position.day);
      let kind = "free",
        why = "";
      if (absences.some((a) => AWAY.has(a.reason))) {
        kind = "unavailable";
        why = "נעדר באותו יום";
      }
      for (const s of busy(team, e.id, position.day)) {
        if (kind === "unavailable") break;
        if (s.startAt < target.endAt && target.startAt < s.endAt) {
          kind = "unavailable";
          why = "עובד באותה שעה";
        } else if (
          s.endAt.getTime() === target.startAt.getTime() ||
          s.startAt.getTime() === target.endAt.getTime()
        ) {
          kind = "double";
          why = "משמרת כפולה";
        } else {
          const gap = Math.min(
            Math.abs(target.startAt.getTime() - s.endAt.getTime()),
            Math.abs(s.startAt.getTime() - target.endAt.getTime()),
          );
          if (gap < LIMITS.minRestHours * HOUR && kind === "free") {
            kind = "shortRest";
            why = `מנוחה של ${Math.round(gap / HOUR)} שעות בלבד`;
          }
        }
      }
      return { employee: e, kind, why, recentBackups: backups.get(e.id) || 0 };
    })
    .sort(
      (a, b) =>
        order[a.kind] - order[b.kind] || a.recentBackups - b.recentBackups,
    );
}

/** Safety warnings for one employee: long continuous work and short rest. */
export function workWarnings(team, id, from, to) {
  const shifts = [];
  for (let day = addDays(from, -1); day <= to; day = addDays(day, 1))
    shifts.push(...employeeShifts(team, id, day).shifts);
  shifts.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  const warnings = [];
  let block = null;
  const close = () => {
    if (!block) return;
    const hours = (block.endAt.getTime() - block.startAt.getTime()) / HOUR;
    if (hours > LIMITS.maxContinuousHours && block.day >= from)
      warnings.push({ kind: "continuous", day: block.day, hours });
  };
  for (const s of shifts) {
    if (block && s.startAt <= block.endAt) {
      if (s.endAt > block.endAt) block.endAt = s.endAt;
      continue;
    }
    if (block) {
      const rest = (s.startAt.getTime() - block.endAt.getTime()) / HOUR;
      if (rest < LIMITS.minRestHours && s.day >= from && s.day <= to)
        warnings.push({ kind: "rest", day: s.day, hours: rest });
    }
    close();
    block = { day: s.day, startAt: s.startAt, endAt: s.endAt };
  }
  close();
  return warnings;
}

/**
 * Preview of an absence request: which of the employee's days are work days,
 * and which of those leave a position that needs a backup.
 */
export function absenceImpact(team, id, from, to) {
  const days = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    // A shift the manager set as not worked is not part of the absence.
    const own = positions(team, day).filter(
      (p) => p.owner === id && !(p.manual && p.status === "absent"),
    );
    const covering = employeeShifts(team, id, day).shifts.filter(
      (s) => s.covering,
    );
    days.push({
      day,
      rest: !own.length && !covering.length,
      positions: own,
      covering,
      needsCover: own.some((p) => p.needsCover) || covering.length > 0,
    });
  }
  return days;
}
