// Runs the Supabase migration and seed against real Postgres (PGlite) with a
// minimal stand-in for Supabase's auth schema and roles.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { employeeDay, positions } from "../src/lib/team.js";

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
alter default privileges in schema public grant execute on functions to anon, authenticated;
create publication supabase_realtime;
`;

// Each test gets its own database; close it afterwards, or running every
// test runs out of WebAssembly memory.
const open = [];
afterEach(async () => {
  while (open.length) await open.pop().close();
});

async function setup() {
  const db = new PGlite();
  open.push(db);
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

test("a published gap is not flagged; the other manager just hears of the publish", async () => {
  const { as, rpc, ids } = await setup();
  await as("צביקה");
  await rpc("select public.publish_changes(0, $1)", [
    JSON.stringify([op(ids, { reason: "sick" })]),
  ]);
  await as("עומרי");
  const items = (await inbox(rpc)).items;
  assert.deepEqual(
    items.map((i) => i.kind),
    ["published"],
  );
  assert.equal(
    items.some((i) => i.urgent),
    false,
  );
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

// Requests --------------------------------------------------------------

/** Next own shift of an employee from today+offset, as a request item. */
async function shiftOf(snapshot, id, offset = 2) {
  const team = await snapshot();
  // "Today" as the server sees it (Israel), not UTC.
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
  }).format(new Date());
  for (let n = offset; n < offset + 20; n++) {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    const day = d.toISOString().slice(0, 10);
    const p = positions(team, day).find((x) => x.owner === id);
    if (p)
      return { date: day, slot: p.slot, owner: id, needsCover: p.needsCover };
  }
  throw new Error("no shift");
}
const submit = (
  rpc,
  kind,
  items,
  { partner = null, reason = "", from, to } = {},
) =>
  rpc("select public.submit_request($1, $2, $3, $4, $5, $6) as id", [
    kind,
    from || items[0].date,
    to || items[items.length - 1].date,
    JSON.stringify(items),
    partner,
    reason,
  ]).then((r) => r.id);
const requests = async (rpc) =>
  (await rpc("select public.requests_snapshot() as r")).r;
/** The current user's pending offer on a request. */
const offerFor = async (rpc, requestId, candidate) =>
  (await requests(rpc)).mine
    .find((r) => r.id === requestId)
    .items.flatMap((i) => i.offers)
    .find((o) => o.status === "pending" && o.candidate === candidate);

test("absence: backup must agree before a manager can approve", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("דודו");
  const item = await shiftOf(snapshot, ids["דודו"]);
  const id = await submit(rpc, "absence", [{ ...item, backup: ids["אלעד"] }], {
    reason: "vacation",
  });

  await as("עומרי");
  assert.equal((await inbox(rpc)).items[0].title, "בקשה חדשה: דודו");
  await rejects(
    rpc("select public.approve_request($1)", [id]),
    /missing_backup/,
  );

  await as("אלעד");
  const offer = await offerFor(rpc, id, ids["אלעד"]);
  assert.equal((await inbox(rpc)).items[0].kind, "offer");
  await rpc("select public.respond_offer($1, true)", [offer.id]);

  await as("עומרי");
  await rpc("select public.approve_request($1)", [id]);
  const team = await snapshot();
  const a = team.assignments.find(
    (x) => x.date === item.date && x.owner === ids["דודו"],
  );
  assert.equal(a.filledBy, ids["אלעד"]);
  assert.equal(a.reason, "vacation");

  await as("דודו");
  assert.equal((await requests(rpc)).mine[0].status, "approved");
  assert.ok((await inbox(rpc)).items.some((n) => n.title === "הבקשה אושרה"));
  await as("אלעד");
  assert.ok((await inbox(rpc)).items.some((n) => n.title === "הגיבוי אושר"));
});

test("sick report publishes a gap now; the first backup to accept fills it", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("בני");
  const item = await shiftOf(snapshot, ids["בני"], 0);
  const id = await submit(rpc, "report", [item], { reason: "sick" });
  let team = await snapshot();
  const gap = team.assignments.find((x) => x.owner === ids["בני"]);
  assert.equal(gap.filledBy, null);
  assert.equal(gap.reason, "sick");

  await as("צביקה");
  const alert = (await inbox(rpc)).items.find((n) => n.kind === "report");
  assert.equal(alert.urgent, true);
  const req = (await requests(rpc)).open.find((r) => r.id === id);
  await rpc("select public.offer_backup($1, $2)", [
    req.items[0].id,
    [ids["דודו"], ids["נגב"]],
  ]);

  await as("נגב");
  await rpc("select public.respond_offer($1, true)", [
    (await offerFor(rpc, id, ids["נגב"])).id,
  ]);
  team = await snapshot();
  assert.equal(
    team.assignments.find((x) => x.owner === ids["בני"]).filledBy,
    ids["נגב"],
  );

  await as("דודו");
  const mine = (await requests(rpc)).mine.find((r) => r.id === id);
  const dudu = mine.items[0].offers.find((o) => o.candidate === ids["דודו"]);
  assert.equal(dudu.status, "cancelled");
  await rejects(
    rpc("select public.respond_offer($1, true)", [dudu.id]),
    /offer_closed/,
  );
});

test("swap: partner consent, then manager approval moves both shifts", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("דודו");
  const mineItem = await shiftOf(snapshot, ids["דודו"]);
  const theirs = await shiftOf(snapshot, ids["בני"], 6);
  const [a, b] = [mineItem, theirs].sort((x, y) =>
    x.date.localeCompare(y.date),
  );
  const id = await submit(rpc, "swap", [a, b], { partner: ids["בני"] });

  await as("עומרי");
  await rejects(
    rpc("select public.approve_request($1)", [id]),
    /partner_pending/,
  );

  await as("בני");
  await rpc("select public.respond_offer($1, true)", [
    (await offerFor(rpc, id, ids["בני"])).id,
  ]);
  await as("עומרי");
  await rpc("select public.approve_request($1)", [id]);
  const team = await snapshot();
  const by = (owner) => team.assignments.find((x) => x.owner === owner);
  assert.equal(by(ids["דודו"]).filledBy, ids["בני"]);
  assert.equal(by(ids["בני"]).filledBy, ids["דודו"]);
  assert.equal(by(ids["דודו"]).reason, "swap");
});

test("a declined swap is closed and the requester is told", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("דודו");
  const item = await shiftOf(snapshot, ids["דודו"]);
  const id = await submit(rpc, "giveaway", [item], { partner: ids["בני"] });
  await as("בני");
  await rpc("select public.respond_offer($1, false)", [
    (await offerFor(rpc, id, ids["בני"])).id,
  ]);
  await as("דודו");
  const r = (await requests(rpc)).mine.find((x) => x.id === id);
  assert.equal(r.status, "cancelled");
  assert.equal(r.partnerStatus, "declined");
  assert.ok((await inbox(rpc)).items.some((n) => n.title === "בני סירב"));
});

test("own requests need the other manager, or an explicit self-approval", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("צביקה");
  const item = await shiftOf(snapshot, ids["צביקה"]);
  assert.equal(item.needsCover, false);
  const id = await submit(rpc, "absence", [item], { reason: "vacation" });
  await rejects(rpc("select public.approve_request($1)", [id]), /own_request/);
  await rpc("select public.approve_request($1, true)", [id]);
  await as("עומרי");
  assert.ok(
    (await inbox(rpc)).items.some((n) => n.title === "צביקה אישר בקשה של עצמו"),
  );
  await as("בני");
  await rejects(rpc("select public.approve_request($1)", [id]), /forbidden/);
});

test("cancelling an approved absence restores the schedule and tells the backup", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("דודו");
  const item = await shiftOf(snapshot, ids["דודו"]);
  const id = await submit(rpc, "absence", [{ ...item, backup: ids["נגב"] }], {
    reason: "vacation",
  });
  await as("נגב");
  await rpc("select public.respond_offer($1, true)", [
    (await offerFor(rpc, id, ids["נגב"])).id,
  ]);
  await as("עומרי");
  await rpc("select public.approve_request($1)", [id]);

  await as("דודו");
  const cancel = (await rpc("select public.cancel_request($1) as c", [id])).c;
  assert.notEqual(cancel, id);
  await as("עומרי");
  await rpc("select public.approve_request($1)", [cancel]);
  assert.equal((await snapshot()).assignments.length, 0);
  await as("נגב");
  assert.ok((await inbox(rpc)).items.some((n) => n.title === "הגיבוי בוטל"));
  await as("דודו");
  const r = (await requests(rpc)).mine.find((x) => x.id === id);
  assert.equal(r.status, "cancelled");
});

test("requests are limited to your own shifts and future dates", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("דודו");
  const beni = await shiftOf(snapshot, ids["בני"]);
  await rejects(
    submit(rpc, "absence", [beni], { reason: "vacation" }),
    /forbidden_item/,
  );
  const own = await shiftOf(snapshot, ids["דודו"]);
  await rejects(
    submit(rpc, "absence", [{ ...own, date: "2020-01-01" }], {
      reason: "vacation",
      from: "2020-01-01",
    }),
    /past_date/,
  );
  await rejects(
    submit(rpc, "absence", [own], { reason: "" }),
    /reason_required/,
  );
});

const HOURS = {
  morning: ["07:00", "15:00"],
  afternoon: ["15:00", "23:00"],
  night: ["23:00", "07:00"],
  morningAfternoon: ["07:00", "23:00"],
  afternoonNight: ["15:00", "07:00"],
  special: ["10:00", "18:00"],
};

test("managers set the hours of every shift type; everyone sees them", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("דודו");
  assert.deepEqual((await snapshot()).hours.special, ["11:00", "19:00"]);
  await rejects(
    rpc("select public.settings_save_hours($1)", [JSON.stringify(HOURS)]),
    /forbidden/,
  );

  await as("צביקה");
  await rpc("select public.settings_save_hours($1)", [JSON.stringify(HOURS)]);
  await as("דודו");
  const team = await snapshot();
  assert.deepEqual(team.hours, HOURS);
  assert.equal(Number(team.version), 1);
  assert.equal(
    employeeDay(team, ids["דודו"], "2026-12-06").hours,
    "07:00–15:00",
  );
});

test("hours must cover every type with valid, distinct times", async () => {
  const { as, rpc } = await setup();
  await as("עומרי");
  const bad = (h) =>
    rpc("select public.settings_save_hours($1)", [JSON.stringify(h)]);
  const { special, ...missing } = HOURS;
  await rejects(bad(missing), /bad_hours/);
  await rejects(bad({ ...HOURS, extra: ["01:00", "02:00"] }), /bad_hours/);
  await rejects(bad({ ...HOURS, night: ["23:00", "23:00"] }), /bad_hours/);
  await rejects(bad({ ...HOURS, night: ["24:00", "07:00"] }), /hhmm/);
  await rejects(bad({ ...HOURS, night: ["23:00"] }), /bad_hours/);
});

test("internal functions cannot be called from the app, even by managers", async () => {
  const { as, rpc, ids } = await setup();
  await as("בני");
  await rejects(
    rpc("select public._publish_core(null, $1, '', $2)", [
      JSON.stringify([op(ids, { filledBy: ids["בני"] })]),
      ids["בני"],
    ]),
    /permission denied/,
  );
  await as("עומרי");
  await rejects(
    rpc("select public._notify($1, 'x', 'x', 'x')", [ids["בני"]]),
    /permission denied/,
  );
  // Public RPCs still work.
  assert.ok(
    (await rpc("select public.team_snapshot() as s")).s.version !== undefined,
  );
});

test("a manual day is exactly what the manager set, and nothing else changes", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("עומרי");
  // 2026-12-06: Dudu is rostered morning; set him to night by hand.
  await rpc("select public.publish_changes(0, $1)", [
    JSON.stringify([
      {
        kind: "day.set",
        date: "2026-12-06",
        employeeId: ids["דודו"],
        type: "night",
      },
    ]),
  ]);
  let team = await snapshot();
  assert.deepEqual(
    team.days.map((d) => [d.type, d.start]),
    [["night", null]],
  );
  assert.equal(employeeDay(team, ids["דודו"], "2026-12-06").type, "night");
  // Elad keeps his own night; nobody "covers" anybody.
  assert.equal(employeeDay(team, ids["אלעד"], "2026-12-06").type, "night");
  assert.deepEqual(employeeDay(team, ids["אלעד"], "2026-12-06").covering, []);
  assert.equal(team.assignments.length, 0);

  await as("דודו");
  assert.equal((await inbox(rpc)).items[0].body, "06.12");

  await as("עומרי");
  await rejects(
    rpc("select public.publish_changes(1, $1)", [
      JSON.stringify([
        {
          kind: "day.set",
          date: "2026-12-06",
          employeeId: ids["דודו"],
          type: "special",
        },
      ]),
    ]),
    /bad_hours/,
  );
  await rpc("select public.publish_changes(1, $1)", [
    JSON.stringify([
      {
        kind: "day.set",
        date: "2026-12-06",
        employeeId: ids["דודו"],
        type: "special",
        start: "11:00",
        end: "19:00",
      },
    ]),
  ]);
  team = await snapshot();
  assert.equal(
    employeeDay(team, ids["דודו"], "2026-12-06").hours,
    "11:00–19:00",
  );
  // Back to the rotation.
  await rpc("select public.publish_changes(2, $1)", [
    JSON.stringify([
      { kind: "day.clear", date: "2026-12-06", employeeId: ids["דודו"] },
    ]),
  ]);
  team = await snapshot();
  assert.equal(team.days.length, 0);
  assert.equal(employeeDay(team, ids["דודו"], "2026-12-06").type, "morning");
  const h = (await rpc("select public.history() as h")).h;
  assert.equal(h[0].entity, "day");
  assert.equal(h[0].after, null);
});

test("manual days go through the draft like any change", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("עומרי");
  const set = (type) => ({
    kind: "day.set",
    date: "2026-12-07",
    employeeId: ids["בני"],
    type,
  });
  await rpc("select public.draft_add($1)", [JSON.stringify([set("off")])]);
  await rpc("select public.draft_add($1)", [JSON.stringify([set("morning")])]);
  const draft = (await rpc("select public.draft_snapshot() as d")).d;
  assert.equal(draft.ops.length, 1);
  assert.equal(draft.ops[0].op.type, "morning");
  await rejects(
    rpc("select public.draft_add($1)", [JSON.stringify([{ ...set("x") }])]),
    /bad_type/,
  );
  await rpc("select public.publish_draft(0)");
  assert.equal(
    employeeDay(await snapshot(), ids["בני"], "2026-12-07").type,
    "morning",
  );
});

test("a manager can mark someone absent for a day", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("עומרי");
  await rpc("select public.publish_changes(0, $1)", [
    JSON.stringify([
      {
        kind: "day.set",
        date: "2026-12-06",
        employeeId: ids["דודו"],
        type: "absent",
      },
      {
        kind: "day.set",
        date: "2026-12-06",
        employeeId: ids["נגב"],
        type: "morning",
      },
    ]),
  ]);
  const team = await snapshot();
  assert.equal(employeeDay(team, ids["דודו"], "2026-12-06").type, "absent");
  assert.equal(employeeDay(team, ids["נגב"], "2026-12-06").type, "morning");
});

test("a backup's manual day records whom it covers", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("עומרי");
  await rpc("select public.publish_changes(0, $1)", [
    JSON.stringify([
      {
        kind: "day.set",
        date: "2026-12-06",
        employeeId: ids["דודו"],
        type: "absent",
      },
      {
        kind: "day.set",
        date: "2026-12-06",
        employeeId: ids["נגב"],
        type: "morning",
        covers: ids["דודו"],
      },
    ]),
  ]);
  const team = await snapshot();
  assert.deepEqual(employeeDay(team, ids["נגב"], "2026-12-06").covering, [
    ids["דודו"],
  ]);
});

/** A day when \`off\` is off by the rotation and \`works\` works, from today+offset. */
async function offWhileWorks(snapshot, off, works, offset = 2) {
  const team = await snapshot();
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
  }).format(new Date());
  for (let n = offset; n < offset + 30; n++) {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    const day = d.toISOString().slice(0, 10);
    const list = positions(team, day);
    const theirs = list.find((p) => p.owner === works);
    if (!list.some((p) => p.owner === off) && theirs)
      return { date: day, slot: theirs.slot, owner: works, needsCover: true };
  }
  throw new Error("no such day");
}

test("on a day off you can take a colleague's shift; they agree, a manager approves", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("דודו");
  const item = await offWhileWorks(snapshot, ids["דודו"], ids["בני"]);
  const id = await submit(rpc, "swap", [item], { partner: ids["בני"] });

  await as("בני");
  assert.ok((await inbox(rpc)).items.some((n) => n.title === "בקשת החלפה"));
  await rpc("select public.respond_swap($1, true)", [id]);
  await as("עומרי");
  await rpc("select public.approve_request($1)", [id]);
  const team = await snapshot();
  assert.equal(employeeDay(team, ids["דודו"], item.date).type, item.slot);
  assert.equal(employeeDay(team, ids["בני"], item.date).type, "off");
  // A swap is not a backup.
  assert.deepEqual(employeeDay(team, ids["דודו"], item.date).covering, []);
});

test("only the partner answers a swap, once", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("דודו");
  const item = await offWhileWorks(snapshot, ids["דודו"], ids["בני"]);
  const id = await submit(rpc, "swap", [item], { partner: ids["בני"] });
  await as("אלעד");
  await rejects(rpc("select public.respond_swap($1, true)", [id]), /forbidden/);
  await as("בני");
  await rpc("select public.respond_swap($1, false)", [id]);
  await rejects(
    rpc("select public.respond_swap($1, true)", [id]),
    /request_closed/,
  );
});

test("an absence asks several people per shift; the first to agree covers it", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("דודו");
  const item = await shiftOf(snapshot, ids["דודו"]);
  const id = await submit(
    rpc,
    "absence",
    [{ ...item, backups: [ids["אלעד"], ids["נגב"]] }],
    { reason: "vacation" },
  );
  const req = (await requests(rpc)).mine.find((r) => r.id === id);
  assert.deepEqual(
    req.items[0].offers.map((o) => o.candidate).sort(),
    [ids["אלעד"], ids["נגב"]].sort(),
  );
  await as("נגב");
  await rpc("select public.respond_offer($1, true)", [
    (await offerFor(rpc, id, ids["נגב"])).id,
  ]);
  await as("אלעד");
  const mine = (await requests(rpc)).mine.find((r) => r.id === id);
  assert.equal(
    mine.items[0].offers.find((o) => o.candidate === ids["אלעד"]).status,
    "cancelled",
  );
});

test("each employee clears finished requests and their own notifications", async () => {
  const { as, rpc, snapshot, ids } = await setup();
  await as("דודו");
  const item = await shiftOf(snapshot, ids["דודו"]);
  const done = await submit(rpc, "absence", [item], { reason: "vacation" });
  await rpc("select public.cancel_request($1)", [done]);
  const item2 = await shiftOf(snapshot, ids["דודו"], 20);
  const open = await submit(rpc, "absence", [item2], { reason: "vacation" });
  // Clearing all hides only the finished one; the pending one stays.
  await rpc("select public.dismiss_requests()");
  assert.deepEqual(
    (await requests(rpc)).mine.map((r) => r.id),
    [open],
  );
  await rpc("select public.dismiss_requests($1)", [[open]]);
  assert.deepEqual(
    (await requests(rpc)).mine.map((r) => r.id),
    [open],
  );

  // Managers still see what was cleared by the employee.
  await as("עומרי");
  assert.ok((await requests(rpc)).open.some((r) => r.id === open));
  const before = (await inbox(rpc)).items.length;
  assert.ok(before > 0);
  await rpc("select public.delete_notifications($1)", [
    [(await inbox(rpc)).items[0].id],
  ]);
  assert.equal((await inbox(rpc)).items.length, before - 1);
  await rpc("select public.delete_notifications()");
  assert.equal((await inbox(rpc)).items.length, 0);
  // Not someone else's.
  await as("צביקה");
  assert.ok((await inbox(rpc)).items.length > 0);
});
