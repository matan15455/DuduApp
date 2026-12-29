import test from "node:test";
import assert from "node:assert/strict";
import { addDays } from "../src/lib/schedule.js";
import {
  absenceImpact,
  backupCandidates,
  crewLabel,
  crewSlot,
  dayRoster,
  employeeDay,
  nowAndNext,
  orphans,
  positions,
  vacancies,
  workWarnings,
} from "../src/lib/team.js";

// 2026-12-06 is a Sunday. Crew 1 starts morning on it; the others are offset
// by four days so every slot always has exactly one crew.
const A = "2026-12-06";
const crew = (id, members, offset) => ({
  id,
  name: id,
  members: members.map((employeeId) => ({ employeeId })),
  rotations: [{ from: "2026-01-01", anchor: addDays(A, -offset) }],
});
const fixture = (over = {}) => ({
  hours: {
    morning: ["06:00", "14:00"],
    afternoon: ["14:00", "22:00"],
    night: ["22:00", "06:00"],
  },
  employees: ["dudu", "beni", "elad", "omri", "negev", "zvika"].map((id) => ({
    id,
    name: id,
    role: id === "omri" || id === "zvika" ? "manager" : "worker",
  })),
  crews: [
    crew("c1", ["dudu"], 0),
    crew("c2", ["beni"], 4),
    crew("c3", ["elad"], 8),
    crew("c4", ["omri", "negev"], 12),
  ],
  fixed: [
    {
      employeeId: "zvika",
      weekdays: [0, 1, 2, 3, 4],
      slot: "morning",
      start: "07:00",
      end: "16:00",
    },
  ],
  assignments: [],
  extras: [],
  ...over,
});
const slotOf = (team, day, slot) =>
  dayRoster(team, day).slots[slot].map((p) => p.filledBy);

test("every day each slot has exactly one crew and one crew rests", () => {
  const team = fixture();
  for (let n = -40; n < 40; n++) {
    const day = addDays(A, n);
    const slots = team.crews.map((c) => crewSlot(c, day)).sort();
    assert.deepEqual(slots, ["afternoon", "morning", "night", "off"]);
  }
  assert.deepEqual(slotOf(team, A, "morning"), ["dudu", "zvika"]);
  assert.deepEqual(slotOf(team, A, "afternoon"), ["beni"]);
  assert.deepEqual(slotOf(team, A, "night"), ["elad"]);
  assert.deepEqual(dayRoster(team, A).resting, ["omri", "negev"]);
  assert.deepEqual(slotOf(team, addDays(A, 4), "morning"), [
    "omri",
    "negev",
    "zvika",
  ]);
});

test("fixed pattern skips weekends and holidays and never needs cover", () => {
  const friday = addDays(A, 5);
  assert.deepEqual(
    slotOf(fixture(), friday, "morning").includes("zvika"),
    false,
  );
  const holiday = fixture({ isHoliday: (d) => d === A });
  assert.equal(slotOf(holiday, A, "morning").includes("zvika"), false);
  const away = fixture({
    assignments: [
      {
        date: A,
        slot: "morning",
        owner: "zvika",
        filledBy: null,
        reason: "vacation",
      },
    ],
  });
  const p = positions(away, A).find((x) => x.owner === "zvika");
  assert.equal(p.status, "absent");
  assert.deepEqual(vacancies(away, A, A), []);
});

test("one absent member of a two-person crew is a vacancy even if the other works", () => {
  const day = addDays(A, 4);
  const team = fixture({
    assignments: [
      {
        date: day,
        slot: "morning",
        owner: "negev",
        filledBy: null,
        reason: "sick",
      },
    ],
  });
  const v = vacancies(team, day, day);
  assert.equal(v.length, 1);
  assert.equal(v[0].owner, "negev");
  assert.deepEqual(slotOf(team, day, "morning"), ["omri", null, "zvika"]);
});

test("cover shows on both calendars and a double shift uses the combined type", () => {
  // Dudu works morning on A; Beni is afternoon. Dudu covers Beni = double.
  const team = fixture({
    assignments: [
      {
        date: A,
        slot: "afternoon",
        owner: "beni",
        filledBy: "dudu",
        reason: "vacation",
      },
    ],
  });
  const dudu = employeeDay(team, "dudu", A);
  assert.equal(dudu.type, "morningAfternoon");
  assert.equal(dudu.hours, "06:00–22:00");
  assert.deepEqual(dudu.covering, ["beni"]);
  const beni = employeeDay(team, "beni", A);
  // Missing a rostered shift is an absence, not a rotation day off.
  assert.equal(beni.type, "absent");
  assert.equal(beni.base, "afternoon");
  assert.equal(beni.absent, true);
  assert.equal(beni.typeChanged, true);
});

test("night belongs to its start date and 'now' finds yesterday's night", () => {
  const team = fixture();
  const at2am = new Date(`${addDays(A, 1)}T02:00:00`);
  const { current, next } = nowAndNext(team, at2am);
  assert.equal(current.length, 1);
  assert.equal(current[0].slot, "night");
  assert.equal(current[0].day, A);
  assert.deepEqual(
    current[0].positions.map((p) => p.filledBy),
    ["elad"],
  );
  assert.equal(next.slot, "morning");
  assert.equal(next.day, addDays(A, 1));
  // 08:00 on a weekday: crew morning and Zvika overlap in the same slot group.
  const morning = nowAndNext(team, new Date(`${A}T08:00:00`)).current[0];
  assert.deepEqual(
    morning.positions.map((p) => p.filledBy),
    ["dudu", "zvika"],
  );
  assert.equal(morning.endAt.getHours(), 16);
});

test("backup candidates rank free before double before short rest and exclude overlaps", () => {
  const team = fixture({
    assignments: [
      { date: A, slot: "night", owner: "elad", filledBy: null, reason: "sick" },
    ],
  });
  const vacancy = vacancies(team, A, A)[0];
  const ranked = backupCandidates(team, vacancy);
  const kind = Object.fromEntries(ranked.map((c) => [c.employee.id, c.kind]));
  assert.equal(kind.omri, "free"); // crew 4 rests on A
  assert.equal(kind.negev, "free");
  assert.equal(kind.beni, "double"); // afternoon 14–22 then night
  // Morning ends 14:00 (8h rest is fine), but the night runs straight into his
  // next morning at 06:00, so it is still a 16-hour double.
  assert.equal(kind.dudu, "double");
  assert.equal(ranked.at(-1).kind !== "free", true);
  assert.equal(
    ranked.some((c) => c.employee.id === "elad"),
    false,
  );
});

test("fairness breaks ties by recent backups", () => {
  const prev = addDays(A, -3);
  const team = fixture({
    assignments: [
      {
        date: prev,
        slot: "morning",
        owner: "beni",
        filledBy: "omri",
        reason: "vacation",
      },
      { date: A, slot: "night", owner: "elad", filledBy: null, reason: "sick" },
    ],
  });
  const ranked = backupCandidates(team, vacancies(team, A, A)[0]);
  const free = ranked
    .filter((c) => c.kind === "free")
    .map((c) => c.employee.id);
  assert.ok(free.indexOf("negev") < free.indexOf("omri"));
});

test("vacation or sickness blocks backup, a swap does not", () => {
  const sick = fixture({
    assignments: [
      { date: A, slot: "night", owner: "elad", filledBy: null, reason: "sick" },
      {
        date: A,
        slot: "morning",
        owner: "dudu",
        filledBy: "zvika",
        reason: "vacation",
      },
    ],
  });
  const c = backupCandidates(sick, vacancies(sick, A, A)[0]);
  assert.equal(c.find((x) => x.employee.id === "dudu").kind, "unavailable");
});

test("absence impact separates natural rest from shifts needing cover", () => {
  const impact = absenceImpact(fixture(), "dudu", A, addDays(A, 15));
  assert.equal(impact.filter((d) => d.needsCover).length, 12);
  assert.equal(impact.filter((d) => d.rest).length, 4);
});

test("warnings flag 16 hours continuous and night-into-morning rest", () => {
  const team = fixture({
    assignments: [
      {
        date: A,
        slot: "afternoon",
        owner: "beni",
        filledBy: "dudu",
        reason: "vacation",
      },
    ],
  });
  assert.deepEqual(
    workWarnings(team, "dudu", A, A).map((w) => [w.kind, w.hours]),
    [["continuous", 16]],
  );
  // Elad works night on A (22–06); covering Dudu's morning on A+1 leaves 0h rest.
  const tired = fixture({
    assignments: [
      {
        date: addDays(A, 1),
        slot: "morning",
        owner: "dudu",
        filledBy: "elad",
        reason: "sick",
      },
    ],
  });
  const kinds = workWarnings(tired, "elad", A, addDays(A, 1)).map(
    (w) => w.kind,
  );
  assert.ok(kinds.includes("continuous"));
});

test("rotation change is effective-dated and orphans exceptions after it", () => {
  const team = fixture({
    assignments: [
      {
        date: addDays(A, 10),
        slot: "afternoon",
        owner: "dudu",
        filledBy: "beni",
        reason: "vacation",
      },
    ],
  });
  team.crews[0].rotations.push({ from: addDays(A, 8), anchor: addDays(A, 8) });
  // Day 7 of the cycle (4 mornings, 3 afternoons) is the first night.
  assert.equal(crewSlot(team.crews[0], addDays(A, 7)), "night");
  assert.equal(crewSlot(team.crews[0], addDays(A, 8)), "morning");
  assert.equal(orphans(team, A, addDays(A, 20)).length, 1);
});

test("custom hours on a position mark the day without changing its type", () => {
  const team = fixture({
    assignments: [
      {
        date: A,
        slot: "morning",
        owner: "dudu",
        filledBy: "dudu",
        start: "07:00",
        end: "15:00",
      },
    ],
  });
  const d = employeeDay(team, "dudu", A);
  assert.equal(d.type, "morning");
  assert.equal(d.customHours, true);
  assert.equal(d.typeChanged, false);
  assert.equal(d.hours, "07:00–15:00");
});

test("a double uses the hours managers set for it, unless edited per shift", () => {
  const cover = [
    {
      date: A,
      slot: "afternoon",
      owner: "beni",
      filledBy: "dudu",
      reason: "vacation",
    },
  ];
  const hours = {
    morning: ["06:00", "14:00"],
    afternoon: ["14:00", "22:00"],
    night: ["22:00", "06:00"],
    morningAfternoon: ["06:30", "21:30"],
  };
  const set = fixture({ hours, assignments: cover });
  assert.equal(employeeDay(set, "dudu", A).hours, "06:30–21:30");
  // Without a double setting, the double spans the two shifts.
  assert.equal(
    employeeDay(fixture({ assignments: cover }), "dudu", A).hours,
    "06:00–22:00",
  );
  // A custom-hours shift inside the double wins.
  const edited = fixture({
    hours,
    assignments: [
      ...cover,
      {
        date: A,
        slot: "morning",
        owner: "dudu",
        filledBy: "dudu",
        start: "07:00",
        end: "14:00",
      },
    ],
  });
  assert.equal(employeeDay(edited, "dudu", A).hours, "07:00–22:00");
});

test("a swapped-away shift is not an absence; a manual backup day is marked", () => {
  const swapped = fixture({
    assignments: [
      {
        date: A,
        slot: "morning",
        owner: "dudu",
        filledBy: "beni",
        reason: "swap",
      },
    ],
  });
  assert.equal(employeeDay(swapped, "dudu", A).type, "off");
  const manual = fixture({
    days: [
      { date: A, employeeId: "dudu", type: "absent" },
      { date: A, employeeId: "negev", type: "morning", covers: "dudu" },
    ],
  });
  assert.equal(employeeDay(manual, "dudu", A).type, "absent");
  assert.deepEqual(employeeDay(manual, "negev", A).covering, ["dudu"]);
});

test("crews are shown as משמרת, whatever they were named before", () => {
  assert.equal(crewLabel({ name: "צוות 4" }), "משמרת 4");
  assert.equal(crewLabel({ name: "משמרת 2" }), "משמרת 2");
  assert.equal(crewLabel({ name: "צוותי" }), "צוותי");
  assert.equal(crewLabel(null), "");
});

test("a swap is not a backup: no backup mark for the one who took the shift", () => {
  const swap = fixture({
    assignments: [
      {
        date: A,
        slot: "afternoon",
        owner: "beni",
        filledBy: "dudu",
        reason: "swap",
      },
    ],
  });
  assert.deepEqual(employeeDay(swap, "dudu", A).covering, []);
  assert.equal(employeeDay(swap, "dudu", A).type, "morningAfternoon");
  const cover = fixture({
    assignments: [
      {
        date: A,
        slot: "afternoon",
        owner: "beni",
        filledBy: "dudu",
        reason: "vacation",
      },
    ],
  });
  assert.deepEqual(employeeDay(cover, "dudu", A).covering, ["beni"]);
});

test("the team cycle: 4 mornings, 3 afternoons, 4 nights, 1 afternoon, 4 off", () => {
  const crew = { rotations: [{ from: "2020-01-01", anchor: A }] };
  const seq = Array.from({ length: 16 }, (_, i) =>
    crewSlot(crew, addDays(A, i)),
  );
  assert.deepEqual(seq.map((x) => x[0]).join(""), "mmmmaaannnnaoooo");
});
