import test from "node:test";
import assert from "node:assert/strict";
import {
  affectedEmployees,
  applyOps,
  describeAudit,
  teamShareText,
  assignOp,
  describeOp,
  hoursOp,
  resetOp,
} from "../src/lib/ops.js";
import { employeeDay, positions, vacancies } from "../src/lib/team.js";

const A = "2026-12-06";
const team = {
  hours: {
    morning: ["06:00", "14:00"],
    afternoon: ["14:00", "22:00"],
    night: ["22:00", "06:00"],
  },
  employees: [
    { id: "dudu", name: "דודו", role: "worker" },
    { id: "beni", name: "בני", role: "worker" },
  ],
  crews: [
    {
      id: "c1",
      name: "משמרת 1",
      members: [{ employeeId: "dudu" }],
      rotations: [{ from: "2020-01-01", anchor: A }],
    },
    {
      id: "c2",
      name: "משמרת 2",
      members: [{ employeeId: "beni" }],
      rotations: [{ from: "2020-01-01", anchor: "2026-12-02" }],
    },
  ],
  fixed: [],
  assignments: [],
  extras: [],
};
const duduMorning = () => positions(team, A).find((p) => p.owner === "dudu");

test("preview applies absence, cover and reset without touching the official team", () => {
  const p = duduMorning();
  const absent = applyOps(team, [assignOp(p, null, "sick")]);
  assert.equal(vacancies(absent, A, A).length, 1);
  assert.equal(vacancies(team, A, A).length, 0);

  const covered = applyOps(absent, [assignOp(p, "beni", "sick")]);
  assert.deepEqual(employeeDay(covered, "beni", A).covering, ["dudu"]);

  const back = applyOps(covered, [resetOp(p)]);
  assert.equal(back.assignments.length, 0);
});

test("hours change keeps the person and marks custom hours", () => {
  const t = applyOps(team, [hoursOp(duduMorning(), "07:00", "15:00")]);
  const d = employeeDay(t, "dudu", A);
  assert.equal(d.type, "morning");
  assert.equal(d.hours, "07:00–15:00");
  assert.equal(d.customHours, true);
});

test("rotation change in the preview moves the crew from its date", () => {
  const t = applyOps(team, [
    {
      kind: "rotation.set",
      crewId: "c1",
      from: "2026-12-08",
      anchor: "2026-12-08",
    },
  ]);
  assert.equal(employeeDay(t, "dudu", "2026-12-08").type, "morning");
  assert.equal(employeeDay(team, "dudu", "2026-12-08").type, "morning"); // day 3 of 4
  assert.equal(employeeDay(t, "dudu", "2026-12-10").type, "morning"); // restarted
  assert.equal(employeeDay(team, "dudu", "2026-12-10").type, "afternoon");
});

test("descriptions name people, reasons and missing cover", () => {
  const p = duduMorning();
  assert.match(
    describeOp(team, assignOp(p, "beni", "vacation")).text,
    /בני מגבה את דודו \(חופשה\)/,
  );
  const gap = describeOp(team, assignOp(p, null, "sick"));
  assert.match(gap.text, /דודו נעדר \(מחלה\)/);
  assert.equal(gap.vacancy, true);
  assert.match(describeOp(team, resetOp(p)).text, /חזרה לסידור הרגיל/);
  assert.match(
    describeOp(team, hoursOp(p, "07:00", "15:00")).text,
    /07:00–15:00/,
  );
});

test("affected employees include owner, backup and whole crews for rotations", () => {
  assert.deepEqual(
    affectedEmployees(team, [
      assignOp(duduMorning(), "beni", "vacation"),
    ]).sort(),
    ["beni", "dudu"],
  );
  assert.deepEqual(
    affectedEmployees(team, [
      { kind: "rotation.set", crewId: "c2", from: A, anchor: A },
    ]),
    ["beni"],
  );
});

test("audit rows describe the new state and what it was before", () => {
  const row = (filled) => ({
    date: A,
    slot: "morning",
    owner: "dudu",
    filled_by: filled,
    reason: "vacation",
    start_time: null,
    end_time: null,
  });
  const d = describeAudit(team, {
    entity: "assignment",
    before: row(null),
    after: row("beni"),
  });
  assert.match(d.text, /בני מגבה את דודו/);
  assert.match(d.was, /דודו נעדר/);
  const first = describeAudit(team, {
    entity: "assignment",
    before: null,
    after: row(null),
  });
  assert.equal(first.was, "לפי הסבב");
  const reset = describeAudit(team, {
    entity: "assignment",
    before: row("beni"),
    after: null,
  });
  assert.match(reset.text, /חזרה לסידור הרגיל/);
});

test("team share text lists each shift, cover and gaps without reasons", () => {
  const t = applyOps(team, [assignOp(duduMorning(), null, "sick")]);
  const text = teamShareText(t, A, A);
  assert.match(text, /^סידור הצוות: 6\.12–6\.12/);
  assert.match(text, /בוקר: חסר \(דודו\)/);
  assert.doesNotMatch(text, /מחלה/);
  const covered = teamShareText(
    applyOps(team, [assignOp(duduMorning(), "beni", "sick")]),
    A,
    A,
  );
  assert.match(covered, /בוקר: בני \(במקום דודו\)/);
});
