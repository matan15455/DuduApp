// Runs the Supabase migration and seed against real Postgres (PGlite) with a
// minimal stand-in for Supabase's auth schema and roles.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { employeeDay } from "../src/lib/team.js";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
// All migrations in order, as Supabase applies them.
const migration = readdirSync(
  new URL("../supabase/migrations/", import.meta.url),
)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => read(`../supabase/migrations/${f}`))
  .join("\n");
const seed = read("../supabase/seed.sql");

const SUPABASE_STUB = `
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
-- Supabase grants new public tables to API roles by default; the migration
-- must revoke them.
alter default privileges in schema public grant all on tables to anon, authenticated;
create publication supabase_realtime;
`;

async function setup() {
  const db = new PGlite();
  await db.exec(SUPABASE_STUB);
  await db.exec(migration);
  await db.exec(seed);
  const ids = Object.fromEntries(
    (await db.query("select name, id from public.employees")).rows.map((r) => [
      r.name,
      r.id,
    ]),
  );
  let n = 0;
  // Act as a fresh signed-in device; optionally claim an employee.
  async function as(name) {
    const uid = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
    await db.exec("reset role");
    await db.query("insert into auth.users (id) values ($1)", [uid]);
    await db.query("select set_config('test.uid', $1, false)", [uid]);
    await db.exec("set role authenticated");
    if (name)
      await db.query("select public.dev_claim_employee($1)", [ids[name]]);
  }
  const rpc = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  const snapshot = async () =>
    (await rpc("select public.team_snapshot() as s")).s;
  return { db, ids, as, rpc, snapshot };
}

const rejects = (promise, message) =>
  assert.rejects(promise, (e) => {
    assert.match(String(e.message), message);
    return true;
  });

test("unlinked device sees only the dev roster, never tables", async () => {
  const { db, as, rpc } = await setup();
  await as(null);
  const roster = (await db.query("select * from public.dev_roster()")).rows;
  assert.equal(roster.length, 6);
  await rejects(rpc("select public.team_snapshot()"), /not_linked/);
  await rejects(
    db.query("select * from public.employees"),
    /permission denied/,
  );
  await rejects(
    db.query("select * from public.app_users"),
    /permission denied/,
  );
  assert.equal(
    (await db.query("select * from public.sync_state")).rows.length,
    0,
  );
});

test("snapshot feeds the engine directly", async () => {
  const { as, snapshot, ids } = await setup();
  await as("דודו");
  const team = await snapshot();
  assert.equal(team.me, ids["דודו"]);
  assert.equal(team.manager, false);
  assert.equal(team.crews.length, 4);
  assert.equal(employeeDay(team, ids["דודו"], "2026-12-06").type, "morning");
  assert.equal(employeeDay(team, ids["עומרי"], "2026-12-06").type, "off");
  assert.equal(employeeDay(team, ids["צביקה"], "2026-12-06").type, "morning");
  assert.equal(employeeDay(team, ids["צביקה"], "2026-12-11").type, "off");
});

test("workers cannot publish or read tables directly", async () => {
  const { db, as, rpc, ids } = await setup();
  await as("בני");
  await rejects(
    rpc("select public.publish_changes(0, $1)", [
      JSON.stringify([
        {
          kind: "assignment.set",
          date: "2026-12-07",
          slot: "afternoon",
          owner: ids["בני"],
          filledBy: null,
          reason: "vacation",
        },
      ]),
    ]),
    /forbidden/,
  );
  await rejects(
    db.query("select * from public.assignments"),
    /permission denied/,
  );
  await rejects(
    db.query("insert into public.app_users values ($1, $2)", [
      "00000000-0000-4000-8000-000000000099",
      ids["עומרי"],
    ]),
    /permission denied/,
  );
  assert.equal(
    (await db.query("select version from public.sync_state")).rows[0].version,
    0,
  );
});

test("manager publishes atomically with version check and history", async () => {
  const { db, as, rpc, snapshot, ids } = await setup();
  await as("עומרי");
  const ops = [
    {
      kind: "assignment.set",
      date: "2026-12-07",
      slot: "morning",
      owner: ids["דודו"],
      filledBy: ids["נגב"],
      reason: "vacation",
    },
    {
      kind: "extra.add",
      date: "2026-12-08",
      employeeId: ids["צביקה"],
      start: "16:00",
      end: "20:00",
      note: "השתלמות",
    },
  ];
  const v = (
    await rpc("select public.publish_changes(0, $1, 'חופשה') as v", [
      JSON.stringify(ops),
    ])
  ).v;
  assert.equal(Number(v), 1);
  await rejects(
    rpc("select public.publish_changes(0, $1)", [JSON.stringify(ops)]),
    /version_conflict/,
  );

  const team = await snapshot();
  assert.equal(Number(team.version), 1);
  const negev = employeeDay(team, ids["נגב"], "2026-12-07");
  assert.deepEqual(negev.covering, [ids["דודו"]]);
  assert.equal(employeeDay(team, ids["צביקה"], "2026-12-08").type, "special");

  // A failing op rolls back the whole batch.
  await rejects(
    rpc("select public.publish_changes(1, $1)", [
      JSON.stringify([
        {
          kind: "assignment.clear",
          date: "2026-12-07",
          slot: "morning",
          owner: ids["דודו"],
        },
        {
          kind: "assignment.set",
          date: "2026-12-09",
          slot: "dawn",
          owner: ids["דודו"],
          filledBy: null,
        },
      ]),
    ]),
    /slot/,
  );
  assert.equal(Number((await snapshot()).version), 1);
  assert.equal((await snapshot()).assignments.length, 1);

  await db.exec("reset role");
  const audit = (
    await db.query(
      "select entity, summary, before, after from public.audit_log order by id",
    )
  ).rows;
  assert.equal(audit.length, 2);
  assert.equal(audit[0].summary, "חופשה");
  assert.equal(audit[0].before, null);
  assert.equal(audit[0].after.filled_by, ids["נגב"]);
});

test("absence reason is private to managers and the people involved", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("צביקה");
  await rpc("select public.publish_changes(0, $1)", [
    JSON.stringify([
      {
        kind: "assignment.set",
        date: "2026-12-07",
        slot: "morning",
        owner: ids["דודו"],
        filledBy: ids["נגב"],
        reason: "sick",
      },
    ]),
  ]);
  const reason = async (name) => {
    await as(name);
    return (await snapshot()).assignments[0].reason;
  };
  assert.equal(await reason("בני"), "away");
  assert.equal(await reason("דודו"), "sick");
  assert.equal(await reason("נגב"), "sick");
  assert.equal(await reason("עומרי"), "sick");
});

test("linked users can read the sync version for realtime", async () => {
  const { db, as } = await setup();
  await as("אלעד");
  const rows = (await db.query("select version from public.sync_state")).rows;
  assert.equal(rows.length, 1);
});

test("turning dev mode off blocks identity picking and past rotation edits", async () => {
  const { db, as, rpc, ids } = await setup();
  await db.exec("update public.settings set dev_mode = false");
  await as("עומרי").catch(() => {});
  await rejects(
    rpc("select public.dev_claim_employee($1)", [ids["עומרי"]]),
    /dev_mode_off/,
  );
  // Link directly (as the future real sign-in would) and try a past rotation.
  await db.exec("reset role");
  const uid = (await db.query("select current_setting('test.uid') as u"))
    .rows[0].u;
  await db.query("insert into public.app_users values ($1, $2)", [
    uid,
    ids["עומרי"],
  ]);
  await db.exec("set role authenticated");
  const crew = (await rpc("select public.team_snapshot() as s")).s.crews[0].id;
  await rejects(
    rpc("select public.publish_changes(0, $1)", [
      JSON.stringify([
        {
          kind: "rotation.set",
          crewId: crew,
          from: "2020-02-01",
          anchor: "2020-02-01",
        },
      ]),
    ]),
    /past_rotation/,
  );
});

const op = (ids, over = {}) => ({
  kind: "assignment.set",
  date: "2026-12-07",
  slot: "morning",
  owner: ids["דודו"],
  filledBy: null,
  reason: "vacation",
  ...over,
});

test("draft is shared by managers and closed to workers", async () => {
  const { as, rpc, ids } = await setup();
  await as("בני");
  await rejects(
    rpc("select public.draft_add($1)", [JSON.stringify([op(ids)])]),
    /forbidden/,
  );
  await rejects(rpc("select public.draft_snapshot()"), /forbidden/);

  await as("עומרי");
  await rpc("select public.draft_add($1)", [JSON.stringify([op(ids)])]);
  await as("צביקה");
  let draft = (await rpc("select public.draft_snapshot() as d")).d;
  assert.equal(draft.ops.length, 1);
  assert.equal(draft.ops[0].author, ids["עומרי"]);
  // A newer change to the same position replaces the older one.
  await rpc("select public.draft_add($1)", [
    JSON.stringify([op(ids, { filledBy: ids["נגב"] })]),
  ]);
  draft = (await rpc("select public.draft_snapshot() as d")).d;
  assert.equal(draft.ops.length, 1);
  assert.equal(draft.ops[0].op.filledBy, ids["נגב"]);
  assert.equal(draft.ops[0].author, ids["צביקה"]);
  assert.equal(Number(draft.version), 2);
});

test("invalid ops are rejected when drafted, not at publish time", async () => {
  const { as, rpc, ids } = await setup();
  await as("עומרי");
  await rejects(
    rpc("select public.draft_add($1)", [
      JSON.stringify([op(ids, { slot: "dawn" })]),
    ]),
    /slot/,
  );
  await rejects(
    rpc("select public.draft_add($1)", [
      JSON.stringify([op(ids, { start: "25:00", end: "07:00" })]),
    ]),
    /hhmm/,
  );
  await rejects(
    rpc("select public.draft_add($1)", [
      JSON.stringify([{ kind: "drop.table" }]),
    ]),
    /unknown_op/,
  );
});

test("publishing the draft applies it, empties it and bumps both versions", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("עומרי");
  await rpc("select public.draft_add($1)", [
    JSON.stringify([
      op(ids, { filledBy: ids["נגב"] }),
      op(ids, { date: "2026-12-08", reason: "sick" }),
    ]),
  ]);
  const draft = (await rpc("select public.draft_snapshot() as d")).d;
  // Publish only the first item.
  await rpc("select public.publish_draft(0, $1)", [[draft.ops[0].id]]);
  let after = (await rpc("select public.draft_snapshot() as d")).d;
  assert.equal(after.ops.length, 1);
  assert.equal(Number((await snapshot()).version), 1);
  // Then the rest.
  await rpc("select public.publish_draft(1)");
  after = (await rpc("select public.draft_snapshot() as d")).d;
  assert.equal(after.ops.length, 0);
  const team = await snapshot();
  assert.equal(Number(team.version), 2);
  assert.equal(team.assignments.length, 2);
  await rejects(rpc("select public.publish_draft(2)"), /empty_draft/);
});

test("a draft item is marked stale when the official schedule changed after it", async () => {
  const { as, rpc, ids } = await setup();
  await as("עומרי");
  await rpc("select public.draft_add($1)", [
    JSON.stringify([op(ids), op(ids, { date: "2026-12-09" })]),
  ]);
  // Zvika handles an emergency on the same position directly.
  await as("צביקה");
  await rpc("select public.publish_changes(0, $1)", [
    JSON.stringify([op(ids, { filledBy: ids["אלעד"], reason: "sick" })]),
  ]);
  const draft = (await rpc("select public.draft_snapshot() as d")).d;
  const stale = Object.fromEntries(draft.ops.map((o) => [o.op.date, o.stale]));
  assert.deepEqual(stale, { "2026-12-07": true, "2026-12-09": false });
  // Publishing with the old version is rejected rather than overwriting.
  await rejects(rpc("select public.publish_draft(0)"), /version_conflict/);
});

const inbox = async (rpc) =>
  (await rpc("select public.my_notifications() as n")).n;

test("publishing notifies affected employees and the other manager, not the actor", async () => {
  const { as, rpc, ids } = await setup();
  await as("עומרי");
  await rpc("select public.publish_changes(0, $1, 'חופשה של דודו')", [
    JSON.stringify([op(ids, { filledBy: ids["נגב"] })]),
  ]);
  assert.equal((await inbox(rpc)).items.length, 0);
  for (const name of ["דודו", "נגב"]) {
    await as(name);
    const n = await inbox(rpc);
    assert.equal(n.unread, 1);
    assert.equal(n.items[0].kind, "schedule");
    assert.equal(n.items[0].body, "07.12 בוקר");
    assert.equal(n.items[0].data.day, "2026-12-07");
  }
  await as("בני");
  assert.equal((await inbox(rpc)).items.length, 0);
  await as("צביקה");
  const z = await inbox(rpc);
  assert.deepEqual(
    z.items.map((i) => i.kind),
    ["published"],
  );
  assert.equal(z.items[0].title, "עומרי פרסם שינויים");
  assert.equal(z.items[0].body, "חופשה של דודו");
});

test("a published gap sends an urgent alert to the other manager", async () => {
  const { as, rpc, ids } = await setup();
  await as("צביקה");
  await rpc("select public.publish_changes(0, $1)", [
    JSON.stringify([op(ids, { reason: "sick" })]),
  ]);
  await as("עומרי");
  const urgent = (await inbox(rpc)).items.find((i) => i.kind === "vacancy");
  assert.equal(urgent.urgent, true);
  assert.equal(urgent.body, "07.12 בוקר · דודו");
  await rpc("select public.mark_notifications_read()");
  assert.equal((await inbox(rpc)).unread, 0);
});

test("push tokens are validated and follow the device's current employee", async () => {
  const { db, as, rpc, ids } = await setup();
  await as("דודו");
  await rejects(
    rpc("select public.register_push_token('nope', 'ios')"),
    /check constraint/,
  );
  await rpc(
    "select public.register_push_token('ExponentPushToken[abc]', 'ios')",
  );
  await rpc("select public.dev_claim_employee($1)", [ids["בני"]]);
  await rpc(
    "select public.register_push_token('ExponentPushToken[abc]', 'ios')",
  );
  await db.exec("reset role");
  const rows = (await db.query("select employee_id from public.push_tokens"))
    .rows;
  assert.deepEqual(
    rows.map((r) => r.employee_id),
    [ids["בני"]],
  );
});

test("history is for managers and records before and after", async () => {
  const { as, rpc, ids } = await setup();
  await as("עומרי");
  await rpc("select public.publish_changes(0, $1)", [
    JSON.stringify([op(ids)]),
  ]);
  await rpc("select public.publish_changes(1, $1)", [
    JSON.stringify([op(ids, { filledBy: ids["אלעד"] })]),
  ]);
  const h = (await rpc("select public.history() as h")).h;
  assert.equal(h.length, 2);
  assert.equal(h[0].before.filled_by, null);
  assert.equal(h[0].after.filled_by, ids["אלעד"]);
  assert.equal(h[0].actor, ids["עומרי"]);
  await as("דודו");
  await rejects(rpc("select public.history()"), /forbidden/);
});

test("managers add employees and move them between crews from a date", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("עומרי");
  const id = (
    await rpc(
      "select public.employee_save(null, 'יוסי', 'worker', true, '{יוסי}') as id",
    )
  ).id;
  let team = await snapshot();
  assert.ok(team.employees.some((e) => e.id === id));
  const crew3 = team.crews.find((c) => c.name === "משמרת 3").id;
  // Beni moves to crew 3 from 2026-12-10.
  await rpc("select public.crew_member_set($1, $2, '2026-12-10')", [
    ids["בני"],
    crew3,
  ]);
  team = await snapshot();
  const day = (d) => employeeDay(team, ids["בני"], d).type;
  const elad = (d) => employeeDay(team, ids["אלעד"], d).type;
  assert.notEqual(day("2026-12-09"), elad("2026-12-09"));
  assert.equal(day("2026-12-10"), elad("2026-12-10"));
  assert.equal(day("2026-12-20"), elad("2026-12-20"));
});

test("the last manager cannot be removed", async () => {
  const { as, rpc, ids } = await setup();
  await as("עומרי");
  await rpc("select public.employee_save($1, 'צביקה', 'worker', true)", [
    ids["צביקה"],
  ]);
  await rejects(
    rpc("select public.employee_save($1, 'עומרי', 'worker', true)", [
      ids["עומרי"],
    ]),
    /last_manager/,
  );
});
