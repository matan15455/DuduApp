// Schedule change operations: built by the manager UI, previewed locally on
// top of the official schedule, and applied on the server by _apply_op().
import { addDays, DOW, META, parse, shortDate } from "./schedule.js";
import { crewLabel, dayRoster, employeeName, positionKey } from "./team.js";

/** Badge count for managers: pending draft items (requests are added by the tab bar). */
export function attentionCount(team, draft) {
  return team?.manager ? draft?.ops.length || 0 : 0;
}

export const REASONS = {
  vacation: "היעדרות",
  sick: "מחלה",
  reserve: "מילואים",
  swap: "החלפה",
  other: "אחר",
  away: "נעדר",
};

/** Mark the rostered owner absent; filledBy null leaves a vacancy. */
export const assignOp = (
  position,
  filledBy,
  reason,
  start = null,
  end = null,
) => ({
  kind: "assignment.set",
  date: position.day,
  slot: position.slot,
  owner: position.owner,
  filledBy,
  reason: filledBy === position.owner ? "" : reason,
  start,
  end,
});
/** Same person, different hours for this day. */
export const hoursOp = (position, start, end) => ({
  kind: "assignment.set",
  date: position.day,
  slot: position.slot,
  owner: position.owner,
  filledBy: position.filledBy,
  reason: position.reason === "away" ? "other" : position.reason,
  start,
  end,
});
/** Back to the rotation: remove the exception. */
export const resetOp = (position) => ({
  kind: "assignment.clear",
  date: position.day,
  slot: position.slot,
  owner: position.owner,
});

/** The team as it would look after the ops are published. */
export function applyOps(team, ops) {
  if (!ops.length) return team;
  const assignments = new Map(
    team.assignments.map((a) => [positionKey(a.date, a.slot, a.owner), a]),
  );
  let extras = team.extras;
  let crews = team.crews;
  let days = team.days || [];
  for (const op of ops) {
    if (op.kind === "assignment.set" || op.kind === "assignment.clear") {
      const key = positionKey(op.date, op.slot, op.owner);
      if (op.kind === "assignment.clear") assignments.delete(key);
      else
        assignments.set(key, {
          date: op.date,
          slot: op.slot,
          owner: op.owner,
          filledBy: op.filledBy ?? null,
          reason: op.reason || "",
          start: op.start || null,
          end: op.end || null,
        });
    } else if (op.kind === "extra.add")
      extras = [...extras, { id: `draft-${extras.length}`, ...op }];
    else if (op.kind === "extra.remove")
      extras = extras.filter((x) => x.id !== op.id);
    else if (op.kind === "day.set" || op.kind === "day.clear") {
      days = days.filter(
        (d) => !(d.date === op.date && d.employeeId === op.employeeId),
      );
      if (op.kind === "day.set")
        days = [
          ...days,
          {
            date: op.date,
            employeeId: op.employeeId,
            type: op.type,
            start: op.start || null,
            end: op.end || null,
            covers: op.covers || null,
          },
        ];
    } else if (op.kind === "rotation.set")
      crews = crews.map((c) =>
        c.id !== op.crewId
          ? c
          : {
              ...c,
              rotations: [
                ...c.rotations.filter((r) => r.from !== op.from),
                { from: op.from, anchor: op.anchor },
              ],
            },
      );
  }
  return {
    ...team,
    assignments: [...assignments.values()],
    extras,
    crews,
    days,
  };
}

const when = (op) =>
  `${DOW[parse(op.date).getDay()]} ${shortDate(op.date)} · ${META[op.slot]?.label || ""}`;

/** Short Hebrew description of a change, for the draft and publish screens. */
export function describeOp(team, op) {
  const name = (id) => employeeName(team, id);
  switch (op.kind) {
    case "assignment.set": {
      const hours = op.start ? ` · ${op.start}–${op.end}` : "";
      if (op.filledBy === op.owner)
        return {
          when: when(op),
          text: `${name(op.owner)}: שעות ${op.start}–${op.end}`,
        };
      const why = REASONS[op.reason] ? ` (${REASONS[op.reason]})` : "";
      return {
        when: when(op),
        text: op.filledBy
          ? `${name(op.filledBy)} מגבה את ${name(op.owner)}${why}${hours}`
          : `${name(op.owner)} לא עובד${why}`,
        vacancy: !op.filledBy,
      };
    }
    case "assignment.clear":
      return { when: when(op), text: `${name(op.owner)}: חזרה לסידור הרגיל` };
    case "extra.add":
      return {
        when: `${DOW[parse(op.date).getDay()]} ${shortDate(op.date)}`,
        text: `${name(op.employeeId)}: משמרת מיוחדת ${op.start}–${op.end}${op.note ? ` · ${op.note}` : ""}`,
      };
    case "extra.remove":
      return { when: "", text: "ביטול משמרת מיוחדת" };
    case "day.set":
      return {
        when: `${DOW[parse(op.date).getDay()]} ${shortDate(op.date)}`,
        text: `${name(op.employeeId)}: ${META[op.type]?.label || ""}${op.type === "special" ? ` ${op.start}–${op.end}` : ""}${op.covers ? ` (במקום ${name(op.covers)})` : ""}`,
      };
    case "day.clear":
      return {
        when: `${DOW[parse(op.date).getDay()]} ${shortDate(op.date)}`,
        text: `${name(op.employeeId)}: חזרה לסבב`,
      };
    case "rotation.set": {
      const crew = team.crews.find((c) => c.id === op.crewId);
      return {
        when: `מ־${shortDate(op.from)}`,
        text: `${crewLabel(crew)}: סבב חדש, בוקר ראשון ב־${shortDate(op.anchor)}`,
      };
    }
    default:
      return { when: "", text: "שינוי לא מוכר" };
  }
}

/** Employees whose own day changes between two versions of the team. */
export function affectedEmployees(team, ops) {
  const ids = new Set();
  for (const op of ops) {
    if (op.owner) ids.add(op.owner);
    if (op.filledBy) ids.add(op.filledBy);
    if (op.employeeId) ids.add(op.employeeId);
    if (op.kind === "rotation.set")
      for (const m of team.crews.find((c) => c.id === op.crewId)?.members || [])
        ids.add(m.employeeId);
  }
  return [...ids];
}

/** Audit rows store table columns; map them back to ops for describeOp. */
function asOp(row) {
  return {
    kind: "assignment.set",
    date: row.date,
    slot: row.slot,
    owner: row.owner,
    filledBy: row.filled_by,
    reason: row.reason,
    start: row.start_time,
    end: row.end_time,
  };
}

export function describeAudit(team, a) {
  const name = (id) => employeeName(team, id) || "עובד";
  switch (a.entity) {
    case "assignment": {
      const now = a.after
        ? describeOp(team, asOp(a.after))
        : describeOp(team, {
            kind: "assignment.clear",
            date: a.before.date,
            slot: a.before.slot,
            owner: a.before.owner,
          });
      const was = a.before ? describeOp(team, asOp(a.before)).text : "לפי הסבב";
      return { when: now.when, text: now.text, was };
    }
    case "extra":
      return a.after
        ? describeOp(team, {
            kind: "extra.add",
            date: a.after.date,
            employeeId: a.after.employee_id,
            start: a.after.start_time,
            end: a.after.end_time,
            note: a.after.note,
          })
        : {
            when: "",
            text: `בוטלה משמרת מיוחדת של ${name(a.before.employee_id)}`,
          };
    case "rotation":
      return describeOp(team, {
        kind: "rotation.set",
        crewId: a.after.crew_id,
        from: a.after.from_date,
        anchor: a.after.anchor,
      });
    case "employee":
      return {
        when: "",
        text: a.before
          ? `עודכנו פרטי ${a.after.name}`
          : `נוסף עובד: ${a.after.name}`,
      };
    case "membership":
      return { when: "", text: `שינוי הרכב: ${name(a.key)}` };
    case "settings":
      return { when: "", text: "עודכנו שעות המשמרות" };
    case "day": {
      const row = a.after || a.before;
      const op = a.after
        ? {
            kind: "day.set",
            date: row.date,
            employeeId: row.employee_id,
            type: row.type,
            start: row.start_time,
            end: row.end_time,
          }
        : { kind: "day.clear", date: row.date, employeeId: row.employee_id };
      return describeOp(team, op);
    }
    default:
      return { when: "", text: a.entity };
  }
}

/**
 * The team schedule as text to share (e.g. to the team's group chat).
 * Who covers whom and gaps are shown; absence reasons are not.
 */
export function teamShareText(team, from, to) {
  if (to < from) return "";
  const name = (id) => employeeName(team, id);
  const days = [];
  for (let day = from; day <= to && days.length < 62; day = addDays(day, 1)) {
    const roster = dayRoster(team, day);
    const lines = [`${DOW[parse(day).getDay()]} ${shortDate(day)}`];
    for (const slot of ["morning", "afternoon", "night"]) {
      const who = roster.slots[slot]
        .filter((p) => p.status !== "absent")
        .map((p) =>
          p.status === "vacant"
            ? `חסר (${name(p.owner)})`
            : p.status === "covered"
              ? `${name(p.filledBy)} (במקום ${name(p.owner)})`
              : name(p.filledBy),
        );
      if (who.length) lines.push(`${META[slot].label}: ${who.join(", ")}`);
    }
    for (const x of roster.extras)
      lines.push(`מיוחדת: ${name(x.employeeId)} ${x.start}–${x.end}`);
    if (roster.resting.length)
      lines.push(`במנוחה: ${roster.resting.map(name).join(", ")}`);
    days.push(lines.join("\n"));
  }
  return `סידור הצוות: ${shortDate(from)}–${shortDate(to)}\n\n${days.join("\n\n")}`;
}

/**
 * Manager's manual edit: this employee's day is exactly `type` (with hours for
 * "special"). Nothing else changes and nothing is inferred.
 */
export const dayOp = (id, day, type, start = "", end = "", covers = null) => ({
  kind: "day.set",
  date: day,
  employeeId: id,
  type,
  ...(type === "special" ? { start, end } : {}),
  // Set when this day is a backup for someone marked absent.
  ...(covers ? { covers } : {}),
});
/** Remove the manual setting: the employee is back on the rotation. */
export const clearDayOp = (id, day) => ({
  kind: "day.clear",
  date: day,
  employeeId: id,
});

/**
 * The draft key of an op: one pending change per key. Must match the
 * server's _op_key() so local (optimistic) edits replace the same items.
 */
export function draftKey(op) {
  switch (op?.kind) {
    case "assignment.set":
    case "assignment.clear":
      return `a|${op.date}|${op.slot}|${op.owner}`;
    case "rotation.set":
      return `r|${op.crewId}|${op.from}`;
    case "extra.remove":
      return `x|${op.id}`;
    case "day.set":
    case "day.clear":
      return `d|${op.date}|${op.employeeId}`;
    default:
      return null;
  }
}
