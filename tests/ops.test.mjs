import test from "node:test";
import { addDays } from "../src/lib/schedule.js";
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
  clearDayOp,
  dayOp,
  draftKey,
} from "../src/lib/ops.js";
import {
  dayRoster,
  employeeDay,
  positions,
  vacancies,
} from "../src/lib/team.js";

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
    /בני מגבה את דודו \(היעדרות\)/,
  );
  const gap = describeOp(team, assignOp(p, null, "sick"));
  assert.match(gap.text, /דודו לא עובד \(מחלה\)/);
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
  assert.match(d.was, /דודו לא עובד/);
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

// Manual days: exactly what the manager chose, nothing inferred.
test("a manual day sets only that employee, with no cover or extras", () => {
  const night = applyOps(team, [dayOp("dudu", A, "night")]);
  const d = employeeDay(night, "dudu", A);
  assert.equal(d.type, "night");
  assert.equal(d.hours, "22:00–06:00");
  assert.equal(d.manual, true);
  assert.equal(night.assignments.length, 0);
  assert.equal(night.extras.length, 0);
  // Beni keeps his afternoon; nobody covers anybody.
  assert.equal(employeeDay(night, "beni", A).type, "afternoon");
  assert.deepEqual(employeeDay(night, "beni", A).covering, []);
  // Dudu's own morning shows him as not working there, and is not a gap.
  const morning = positions(night, A).find(
    (p) => p.owner === "dudu" && p.slot === "morning",
  );
  assert.equal(morning.status, "absent");
  assert.deepEqual(vacancies(night, A, A), []);
  // He is listed in the night slot.
  assert.ok(
    positions(night, A).some(
      (p) => p.slot === "night" && p.filledBy === "dudu",
    ),
  );
});

test("manual doubles, off and custom hours; clearing goes back to the rotation", () => {
  const dbl = applyOps(team, [dayOp("dudu", A, "morningAfternoon")]);
  assert.equal(employeeDay(dbl, "dudu", A).type, "morningAfternoon");
  assert.equal(employeeDay(dbl, "beni", A).type, "afternoon");
  const off = applyOps(team, [dayOp("dudu", A, "off")]);
  assert.equal(employeeDay(off, "dudu", A).work, false);
  const special = applyOps(team, [
    dayOp("dudu", A, "special", "11:00", "19:00"),
  ]);
  assert.equal(employeeDay(special, "dudu", A).hours, "11:00–19:00");
  const back = applyOps(special, [clearDayOp("dudu", A)]);
  assert.equal(employeeDay(back, "dudu", A).type, "morning");
  assert.equal(employeeDay(back, "dudu", A).manual, false);
  assert.match(describeOp(team, dayOp("dudu", A, "night")).text, /דודו: לילה/);
  assert.match(describeOp(team, clearDayOp("dudu", A)).text, /חזרה לסבב/);
});

test("the day view lists a manually moved employee only where they work", () => {
  const night = applyOps(team, [dayOp("dudu", A, "night")]);
  const roster = dayRoster(night, A);
  assert.equal(
    roster.slots.morning.some((p) => p.owner === "dudu"),
    false,
  );
  assert.deepEqual(
    roster.slots.night.map((p) => p.filledBy),
    ["dudu"],
  );
});

test("absent is not a work day", () => {
  const absent = applyOps(team, [dayOp("dudu", A, "absent")]);
  const d = employeeDay(absent, "dudu", A);
  assert.equal(d.type, "absent");
  assert.equal(d.work, false);
});

test("draft keys match the server: one pending change per employee day", () => {
  assert.equal(
    draftKey(dayOp("dudu", A, "night")),
    draftKey(clearDayOp("dudu", A)),
  );
  assert.notEqual(
    draftKey(dayOp("dudu", A, "night")),
    draftKey(dayOp("beni", A, "night")),
  );
  assert.equal(draftKey({ kind: "extra.add" }), null);
});
