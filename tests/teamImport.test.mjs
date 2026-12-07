import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { addDays, parse } from "../src/lib/schedule.js";
import {
  extractTeam,
  importToOps,
  localRows,
  mergeSuggestions,
} from "../src/lib/teamImport.js";
import { applyOps } from "../src/lib/ops.js";
import { employeeDay } from "../src/lib/team.js";

const WD = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];

/** A December 2026 sheet with one block per employee: label rows + name row. */
function workbook(blocks, days = 10) {
  const rows = [];
  for (const { name, base, change } of blocks) {
    const dates = Array.from(
      { length: days },
      (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`,
    );
    rows.push(["תאריך", ...dates.map((d) => String(parse(d).getDate()))]);
    rows.push(["יום", ...dates.map((d) => WD[parse(d).getDay()])]);
    rows.push(["משמרת", ...dates.map((_, i) => base[i] || "")]);
    rows.push([name, ...dates.map((_, i) => change[i] || "")]);
    rows.push([]);
  }
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "דצמבר 26");
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
}

test("every employee's block is found by alias; missing ones report an error", () => {
  const bytes = workbook([
    { name: "דודו 1", base: ["ב", "ב"], change: ["", "ח"] },
    { name: "בני", base: ["צ", "צ"], change: ["", "מ11 עד 19"] },
  ]);
  const result = extractTeam(
    bytes,
    [
      { id: "dudu", name: "דודו", aliases: ["דודו"] },
      { id: "beni", name: "בני", aliases: [] },
      { id: "elad", name: "אלעד", aliases: ["אלעד"] },
    ],
    new Date("2026-12-01T08:00:00"),
  );
  const [dudu, beni, elad] = result;
  assert.equal(dudu.source.entries[1].change, "ח");
  assert.deepEqual(
    localRows(beni.source)
      .slice(0, 2)
      .map((r) => [r.type, r.start, r.end]),
    [
      ["afternoon", "", ""],
      ["special", "11:00", "19:00"],
    ],
  );
  assert.match(elad.error, /אלעד/);
});

test("unclear text needs review and only gets a suggestion", () => {
  const rows = localRows({
    entries: [
      { day: "2026-12-01", base: "ב", change: "", red: false },
      { day: "2026-12-02", base: "ב", change: "השתלמות?", red: false },
    ],
  });
  assert.deepEqual(
    rows.map((r) => r.needsReview),
    [false, true],
  );
  const merged = mergeSuggestions(rows, {
    entries: [
      { day: "2026-12-02", type: "off", start: "", end: "", needsReview: true },
    ],
  });
  assert.equal(merged[1].type, "off");
  assert.equal(merged[1].needsReview, true);
});

// Same crews as tests/team.test.mjs: on A Dudu is morning, Beni afternoon,
// Elad night, Omri+Negev rest.
const A = "2026-12-06";
const crew = (id, members, offset) => ({
  id,
  name: id,
  members: members.map((employeeId) => ({ employeeId })),
  rotations: [{ from: "2026-01-01", anchor: addDays(A, -offset) }],
});
const team = (assignments = []) => ({
  hours: {
    morning: ["06:00", "14:00"],
    afternoon: ["14:00", "22:00"],
    night: ["22:00", "06:00"],
  },
  employees: ["dudu", "beni", "elad", "omri", "negev"].map((id) => ({
    id,
    name: id,
    role: "worker",
  })),
  crews: [
    crew("c1", ["dudu"], 0),
    crew("c2", ["beni"], 4),
    crew("c3", ["elad"], 8),
    crew("c4", ["omri", "negev"], 12),
  ],
  fixed: [],
  assignments,
  extras: [],
});
const day = (type, start = "", end = "") => [{ day: A, type, start, end }];

test("an off day plus someone working that slot becomes a backup", () => {
  const t = team();
  const proposals = importToOps(t, {
    dudu: day("off"),
    omri: day("morning"),
    beni: day("afternoon"),
  });
  assert.equal(proposals.length, 1);
  const [p] = proposals;
  assert.equal(p.selected, true);
  assert.equal(p.op.filledBy, "omri");
  assert.equal(p.op.reason, "vacation");
  const after = applyOps(t, [p.op]);
  assert.deepEqual(employeeDay(after, "omri", A).covering, ["dudu"]);
});

test("matching the rotation proposes nothing", () => {
  assert.deepEqual(
    importToOps(team(), {
      dudu: day("morning"),
      beni: day("afternoon"),
      omri: day("off"),
    }),
    [],
  );
});

test("a double shift in the file covers the absent colleague", () => {
  const proposals = importToOps(team(), {
    dudu: day("morningAfternoon"),
    beni: day("off"),
  });
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].op.owner, "beni");
  assert.equal(proposals[0].op.filledBy, "dudu");
});

test("absence with nobody working the slot is a gap that needs review", () => {
  const [p] = importToOps(team(), { elad: day("off") });
  assert.equal(p.op.filledBy, null);
  assert.equal(p.review, true);
  assert.equal(p.selected, false);
});

test("explicit hours change the employee's own shift", () => {
  const [p] = importToOps(team(), { dudu: day("special", "07:00", "15:00") });
  assert.equal(p.op.filledBy, "dudu");
  assert.equal(p.op.start, "07:00");
  assert.equal(p.selected, true);
});

test("the app wins: contradicting an existing change is shown unselected", () => {
  const t = team([
    {
      date: A,
      slot: "morning",
      owner: "dudu",
      filledBy: "negev",
      reason: "vacation",
    },
  ]);
  // File says Dudu worked as usual.
  const [reset] = importToOps(t, { dudu: day("morning") });
  assert.equal(reset.op.kind, "assignment.clear");
  assert.equal(reset.conflict, true);
  assert.equal(reset.selected, false);
  // File agrees with the app: nothing to do.
  assert.deepEqual(
    importToOps(t, { dudu: day("off"), negev: day("morning") }),
    [],
  );
  // File names a different backup: conflict.
  const [other] = importToOps(t, { dudu: day("off"), omri: day("morning") });
  assert.equal(other.op.filledBy, "omri");
  assert.equal(other.conflict, true);
});

test("work with no matching absence becomes an extra shift for review", () => {
  const [p] = importToOps(team(), { omri: day("night") });
  assert.equal(p.op.kind, "extra.add");
  assert.equal(p.op.start, "22:00");
  assert.equal(p.review, true);
  assert.equal(p.selected, false);
});
