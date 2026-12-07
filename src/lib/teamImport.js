// Team Excel import: every employee's block → reviewed rows → draft ops.
// The app's schedule wins: the file only proposes, and proposals that
// contradict changes already made in the app are shown unselected.
import { extractSchedule, sourceMeaning, validTime } from "./scheduleImport.js";
import { TYPES } from "./schedule.js";
import { employeeName, positions } from "./team.js";
import { assignOp, describeOp, resetOp } from "./ops.js";

/**
 * Extracts each employee's block. Employees whose block is missing or
 * ambiguous get an error instead of failing the whole file.
 * @param {{id: string, name: string, aliases: string[]}[]} employees
 */
export function extractTeam(bytes, employees, now = new Date(), months = 1) {
  const cache = new Map();
  return employees.map((e) => {
    const aliases = e.aliases?.length ? e.aliases : [e.name];
    try {
      return {
        employee: e,
        source: extractSchedule(bytes, now, months, aliases, e.name, cache),
      };
    } catch (error) {
      return { employee: e, error: error.message };
    }
  });
}

/** Decode clear codes locally; anything else needs a suggestion and review. */
export function localRows(source) {
  return source.entries.map((entry) => {
    const known = sourceMeaning(entry);
    return {
      day: entry.day,
      base: entry.base,
      change: entry.change,
      red: entry.red,
      sourceCell: entry.sourceCell,
      type: known?.type || "",
      start: known?.start || "",
      end: known?.end || "",
      needsReview: !known || !!entry.conflict,
    };
  });
}

/** Fill unclear rows with the AI suggestion; they still need a person. */
export function mergeSuggestions(rows, response) {
  const byDay = new Map((response?.entries || []).map((e) => [e.day, e]));
  return rows.map((row) => {
    if (!row.needsReview || row.type) return row;
    const s = byDay.get(row.day);
    if (!s || !TYPES.includes(s.type)) return row;
    const timesOK =
      s.type !== "special" ||
      (validTime(s.start) && validTime(s.end) && s.start !== s.end);
    return timesOK
      ? { ...row, type: s.type, start: s.start || "", end: s.end || "" }
      : row;
  });
}

const SLOTS_OF = {
  morning: ["morning"],
  afternoon: ["afternoon"],
  night: ["night"],
  morningAfternoon: ["morning", "afternoon"],
  afternoonNight: ["afternoon", "night"],
  off: [],
};

/**
 * Turns imported days into proposals against the planned schedule
 * (official + draft).
 * @param {any} planned team
 * @param {Record<string, {day: string, type: string, start: string, end: string}[]>} imported
 *   accepted rows per employee id
 * @returns {{key: string, day: string, op: any, text: string, when: string, selected: boolean, conflict: boolean, review: boolean}[]}
 */
export function importToOps(planned, imported) {
  const byEmployee = new Map(
    Object.entries(imported).map(([id, rows]) => [
      id,
      new Map(rows.map((r) => [r.day, r])),
    ]),
  );
  const days = [
    ...new Set(
      Object.values(imported).flatMap((rows) => rows.map((r) => r.day)),
    ),
  ].sort();
  const proposals = [];
  const propose = (key, day, op, { conflict = false, review = false } = {}) => {
    const d = describeOp(planned, op);
    // A gap in the file may be a misread; a person confirms it.
    const check = review || !!d.vacancy;
    proposals.push({
      key,
      day,
      op,
      text: d.text,
      when: d.when,
      conflict,
      review: check,
      selected: !conflict && !check,
    });
  };

  for (const day of days) {
    const row = (id) => byEmployee.get(id)?.get(day);
    const slotsOf = (r) => (r.type === "special" ? [] : SLOTS_OF[r.type]);
    const list = positions(planned, day);
    const owns = (id, slot) =>
      list.some((p) => p.owner === id && p.slot === slot);
    const filling = new Set(); // `${slot}|${id}` used as a backup
    const coveredSpecial = new Set();

    for (const p of list) {
      const r = row(p.owner);
      if (!r) continue;
      const exception = p.status !== "regular" || p.customHours;
      if (r.type === "special") {
        coveredSpecial.add(p.owner);
        if (p.filledBy === p.owner && p.start === r.start && p.end === r.end)
          continue;
        propose(p.key, day, assignOp(p, p.owner, "", r.start, r.end), {
          conflict: exception,
        });
        continue;
      }
      if (slotsOf(r).includes(p.slot)) {
        // The file says the owner works as rostered.
        if (exception) propose(p.key, day, resetOp(p), { conflict: true });
        continue;
      }
      // The owner is away; find who works this slot instead.
      let filler = null;
      if (p.needsCover)
        for (const [id] of byEmployee) {
          const other = row(id);
          if (
            id !== p.owner &&
            other &&
            slotsOf(other).includes(p.slot) &&
            !owns(id, p.slot) &&
            !filling.has(`${p.slot}|${id}`)
          ) {
            filler = id;
            break;
          }
        }
      if (filler) filling.add(`${p.slot}|${filler}`);
      const reason = r.type === "off" ? "vacation" : "swap";
      if (p.filledBy === filler && p.status !== "regular") continue;
      propose(p.key, day, assignOp(p, filler, reason), {
        // Replacing a different backup already chosen in the app.
        conflict: p.status !== "regular" && p.filledBy !== filler,
      });
    }

    // Work in the file with no position to fill: show for a person to decide.
    for (const [id] of byEmployee) {
      const r = row(id);
      if (!r) continue;
      const extra = (start, end, slot = null) => {
        const exists = planned.extras.some(
          (x) =>
            x.date === day &&
            x.employeeId === id &&
            x.start === start &&
            x.end === end,
        );
        if (!exists)
          propose(
            `extra|${day}|${id}|${start}`,
            day,
            { kind: "extra.add", date: day, employeeId: id, slot, start, end },
            { review: true },
          );
      };
      if (r.type === "special" && !coveredSpecial.has(id))
        extra(r.start, r.end);
      for (const slot of slotsOf(r))
        if (!owns(id, slot) && !filling.has(`${slot}|${id}`))
          extra(planned.hours[slot][0], planned.hours[slot][1], slot);
    }
  }
  return proposals;
}

export const proposalOwner = (team, p) =>
  employeeName(team, p.op.owner || p.op.employeeId);
