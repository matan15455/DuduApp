import { addDays, addMonth, diffDays, iso, parse } from "./dates.js";
import { yomTov } from "./hebrew.js";
import { employeeDay } from "./team.js";
/** @typedef {'morning'|'afternoon'|'night'|'off'|'morningAfternoon'|'afternoonNight'|'special'|'taken'} ShiftType */
/** @typedef {{type?: ShiftType, start?: string, end?: string, note?: string}} Override */
/** @typedef {{version: number, configured: boolean, cycleStart: string, hours: Record<string, string[]>, overrides: Record<string, Override>, reminder: {on: boolean, mode: string, lead: number, at: string}, showHeb: boolean, theme: string, team?: any, teamSyncedAt?: number}} AppData */

export const TYPES = /** @type {ShiftType[]} */ ([
  "morning",
  "afternoon",
  "night",
  "off",
  "morningAfternoon",
  "afternoonNight",
  "special",
]);
export const META = {
  morning: {
    label: "בוקר",
    short: "בוקר",
    icon: "sun",
    vividBg: "#FFE000",
    vividInk: "#211B00",
    symbol: "sun.max.fill",
  },
  afternoon: {
    label: "צהריים",
    short: "צהריים",
    icon: "sunset",
    vividBg: "#FF851B",
    vividInk: "#281100",
    symbol: "sunset.fill",
  },
  night: {
    label: "לילה",
    short: "לילה",
    icon: "moon",
    vividBg: "#2455E8",
    vividInk: "#FFFFFF",
    symbol: "moon.fill",
  },
  off: {
    label: "חופש",
    short: "חופש",
    icon: "home",
    vividBg: "#35E875",
    vividInk: "#062A14",
    symbol: "house.fill",
  },
  morningAfternoon: {
    label: "בוקר + צהריים",
    short: "בוקר+\nצהריים",
    icon: "layers",
    vividBg: "#FFE000",
    vividInk: "#211B00",
    symbol: "square.stack.fill",
    secondaryBg: "#FF003D",
  },
  afternoonNight: {
    label: "צהריים + לילה",
    short: "צהריים+\nלילה",
    icon: "layers",
    vividBg: "#FF851B",
    vividInk: "#281100",
    symbol: "square.stack.fill",
    secondaryBg: "#FF003D",
  },
  // Team mode only: a manager marked the employee away for the day.
  absent: {
    label: "נעדר",
    short: "נעדר",
    icon: "user-x",
    vividBg: "#D6D3CD",
    vividInk: "#3A3833",
    symbol: "person.fill.xmark",
  },
  special: {
    label: "מיוחדת",
    short: "מיוחדת",
    icon: "clock",
    vividBg: "#A855F7",
    vividInk: "#FFFFFF",
    symbol: "clock.fill",
  },
};
export const DOW = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
export { iso, parse, addDays, addMonth, diffDays };
export const shortDate = (day) =>
  `${parse(day).getDate()}.${parse(day).getMonth() + 1}`;
export const longDate = (day) =>
  new Intl.DateTimeFormat("he-IL", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(parse(day));
export const relativeDay = (day, today = iso()) =>
  day === today
    ? "היום"
    : day === addDays(today, 1)
      ? "מחר"
      : `יום ${DOW[parse(day).getDay()]}`;
/** @returns {AppData} */
export function initialData() {
  return {
    version: 1,
    configured: false,
    cycleStart: iso(),
    hours: {
      morning: ["06:00", "14:00"],
      afternoon: ["14:00", "22:00"],
      night: ["22:00", "06:00"],
      morningAfternoon: ["06:00", "22:00"],
      afternoonNight: ["14:00", "06:00"],
    },
    overrides: {},
    reminder: { on: false, mode: "before", lead: 60, at: "20:00" },
    showHeb: true,
    theme: "system",
  };
}
export const cycleIndex = (day, start) =>
  ((diffDays(day, start) % 16) + 16) % 16;
const calendars = new WeakMap();
/** Team snapshot with the holiday calendar attached (snapshots are plain JSON). */
export function teamOf(data) {
  const snapshot = data.team;
  if (!snapshot?.me) return null;
  let team = calendars.get(snapshot);
  if (!team) {
    team = { ...snapshot, isHoliday: yomTov };
    calendars.set(snapshot, team);
  }
  return team;
}
/**
 * One day for the user. Linked to a team: the official team schedule for this
 * employee (personal notes still come from the device). Otherwise the
 * personal cycle with local overrides.
 * @param {AppData} data
 */
export function dayInfo(data, day) {
  const team = teamOf(data);
  if (team) {
    const info = employeeDay(team, team.me, day);
    return {
      ...info,
      baseHours: team.hours[info.base] || null,
      note: data.overrides[day]?.note || "",
    };
  }
  const index = cycleIndex(day, data.cycleStart),
    base = TYPES[Math.floor(index / 4)];
  const override = data.overrides[day] || {},
    // Keep previously saved leave days compatible with the unified off type.
    type = override.type === "taken" ? "off" : override.type || base;
  const work = type !== "off",
    defaults =
      data.hours[type] ||
      (type === "special" ? ["", ""] : initialData().hours[type]);
  const start = work ? override.start || defaults[0] : "",
    end = work ? override.end || defaults[1] : "";
  const customHours =
    work &&
    !!(override.start || override.end) &&
    (type === "special" || start !== defaults[0] || end !== defaults[1]);
  return {
    day,
    index,
    base,
    type,
    work,
    start,
    end,
    hours: work ? `${start}–${end}` : "ללא משמרת",
    baseHours: data.hours[base] || null,
    // Personal mode has no backups; team days fill this in.
    covering: [],
    note: override.note || "",
    customHours,
    typeChanged: type !== base,
    changed: !!(override.type || override.start || override.end),
    overnight: work && end <= start,
  };
}
export function shiftStart(info) {
  return new Date(`${info.day}T${info.start}:00`);
}
export function nextShift(data, now = new Date()) {
  for (let n = 0; n < 400; n++) {
    const info = dayInfo(data, addDays(iso(now), n));
    if (info.work && shiftStart(info) > now) return info;
  }
  return null;
}
export function resetOverride(override = {}) {
  return override.note ? { note: override.note } : {};
}
export function rangeDays(from, to) {
  const count = diffDays(to, from);
  if (!Number.isFinite(count) || count < 0 || count > 365) return [];
  return Array.from({ length: count + 1 }, (_, i) => addDays(from, i));
}
export function shareText(data, from, to, detailed = false) {
  const days = rangeDays(from, to);
  if (!days.length) return "";
  return (
    `המשמרות שלי: ${shortDate(from)}–${shortDate(to)}\n\n` +
    days
      .map((day) => {
        const i = dayInfo(data, day);
        return `${DOW[parse(day).getDay()]} ${shortDate(day)} — ${META[i.type].label}${detailed && i.work ? ` ${i.hours}${i.overnight ? ` (סיום ב־${shortDate(addDays(day, 1))})` : ""}` : ""}`;
      })
      .join("\n")
  );
}
export function reminderPlan(data, now = new Date()) {
  if (!data.reminder.on || !data.configured) return [];
  const result = [];
  for (let n = 0; n < 100 && result.length < 60; n++) {
    const info = dayInfo(data, addDays(iso(now), n));
    if (!info.work) continue;
    const date =
      data.reminder.mode === "day"
        ? new Date(`${addDays(info.day, -1)}T${data.reminder.at}:00`)
        : new Date(shiftStart(info).getTime() - data.reminder.lead * 60000);
    if (date > now)
      result.push({
        day: info.day,
        date,
        // Relative to delivery day, since reminders are scheduled in advance.
        title: `${relativeDay(info.day, iso(date))} — משמרת ${META[info.type].label}`,
        body: `תחילה ב־${info.start} · סיום ${info.overnight ? "למחרת " : ""}ב־${info.end}\n${DOW[parse(info.day).getDay()]} · ${longDate(info.day)}`,
      });
  }
  return result;
}
