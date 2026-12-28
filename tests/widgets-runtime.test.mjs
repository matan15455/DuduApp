import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import * as schedule from "../src/lib/schedule.js";
import * as hebrew from "../src/lib/hebrew.js";
import * as teamLib from "../src/lib/team.js";

const require = createRequire(import.meta.url);
const { transformSync } = require("@babel/core");
const source = readFileSync(
  new URL("../src/services/widgets.js", import.meta.url),
  "utf8",
);
const { code } = transformSync(source, {
  configFile: false,
  babelrc: false,
  plugins: [require.resolve("@babel/plugin-transform-modules-commonjs")],
});

function runtime(nativeModule, platform = "ios", failure = null) {
  let loads = 0;
  let timeline, teamTimeline;
  const exports = {};
  runInNewContext(code, {
    exports,
    Date,
    require(name) {
      if (name === "expo")
        return { requireOptionalNativeModule: () => nativeModule };
      if (name === "react-native") return { Platform: { OS: platform } };
      if (name === "../lib/schedule") return schedule;
      if (name === "../lib/hebrew") return hebrew;
      if (name === "../lib/team") return teamLib;
      if (name === "../widgets/TeamWidget")
        return {
          default: {
            updateTimeline: (entries) => {
              teamTimeline = entries;
            },
          },
        };
      if (name === "../widgets/ShiftsWidget") {
        loads++;
        if (!nativeModule)
          throw new Error("Cannot find native module 'ExpoWidgets'");
        if (failure) throw failure;
        return {
          default: {
            updateTimeline: (entries) => {
              timeline = entries;
            },
          },
        };
      }
      throw new Error(`Unexpected import: ${name}`);
    },
  });
  return {
    service: exports,
    loads: () => loads,
    timeline: () => timeline,
    teamTimeline: () => teamTimeline,
  };
}

test("Expo Go / older build can import and sync without loading native widgets", () => {
  const app = runtime(null);
  assert.equal(app.loads(), 0);
  assert.equal(app.service.widgetsAvailable(), false);
  assert.doesNotThrow(() =>
    app.service.syncWidgets({ ...schedule.initialData(), configured: true }),
  );
  assert.equal(app.loads(), 0);
});
test("supported iOS build lazily loads widgets and publishes its timeline", () => {
  const app = runtime({});
  assert.equal(app.loads(), 0);
  app.service.syncWidgets(schedule.initialData());
  assert.equal(app.loads(), 0);
  app.service.syncWidgets({ ...schedule.initialData(), configured: true });
  assert.equal(app.loads(), 1);
  assert.equal(app.timeline()[0].props.rows.length, 7);
  assert.equal(app.timeline().at(-1).props.expired, true);
});
test("unsupported platforms skip widget imports", () => {
  const app = runtime({}, "android");
  app.service.syncWidgets({ ...schedule.initialData(), configured: true });
  assert.equal(app.loads(), 0);
});
test("actual widget failures still propagate on supported builds", () => {
  const failure = new Error("Invalid widget configuration");
  const app = runtime({}, "ios", failure);
  assert.throws(
    () =>
      app.service.syncWidgets({ ...schedule.initialData(), configured: true }),
    failure,
  );
});
test("linked to a team, the team widget shows who is on now and next, and gaps", () => {
  const A = schedule.iso();
  const team = {
    me: "dudu",
    hours: {
      morning: ["06:00", "14:00"],
      afternoon: ["14:00", "22:00"],
      night: ["22:00", "06:00"],
    },
    employees: [
      { id: "dudu", name: "דודו", role: "worker" },
      { id: "beni", name: "בני", role: "worker" },
      { id: "elad", name: "אלעד", role: "worker" },
    ],
    crews: [
      {
        id: "c1",
        name: "1",
        members: [{ employeeId: "dudu" }],
        rotations: [{ from: "2020-01-01", anchor: A }],
      },
      {
        id: "c2",
        name: "2",
        members: [{ employeeId: "beni" }],
        rotations: [{ from: "2020-01-01", anchor: schedule.addDays(A, -4) }],
      },
      {
        id: "c3",
        name: "3",
        members: [{ employeeId: "elad" }],
        rotations: [{ from: "2020-01-01", anchor: schedule.addDays(A, -8) }],
      },
    ],
    fixed: [],
    assignments: [
      {
        date: A,
        slot: "afternoon",
        owner: "beni",
        filledBy: null,
        reason: "sick",
      },
    ],
    extras: [],
  };
  const app = runtime({});
  app.service.syncWidgets({
    ...schedule.initialData(),
    configured: true,
    team,
  });
  const entries = app.teamTimeline();
  assert.ok(entries.length > 3);
  assert.equal(entries.at(-1).props.expired, true);
  // Arrays from the VM context have another prototype; compare as text.
  const times = entries.map((e) => e.date.getTime());
  assert.equal(
    JSON.stringify(times),
    JSON.stringify([...times].sort((a, b) => a - b)),
  );
  // At 15:00 today: afternoon is on, Beni is missing; night (Elad) is next.
  const at = app.service.teamWidgetProps(
    team,
    "light",
    new Date(`${A}T15:00:00`),
  );
  assert.equal(at.now[0].label, "צהריים");
  // Beni is away and nobody covers: the widget just shows no one.
  assert.equal(at.now[0].names, "");
  assert.equal(at.next.names, "אלעד");
});
