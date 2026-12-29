import test from "node:test";
import assert from "node:assert/strict";
import { addDays } from "../src/lib/schedule.js";
import {
  absenceItems,
  canApprove,
  coverage,
  requestStatus,
  requestTitle,
  waitingForMe,
} from "../src/lib/requests.js";

const A = "2026-12-06"; // Dudu morning A..A+3, rest A+12..A+15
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
      name: "1",
      members: [{ employeeId: "dudu" }],
      rotations: [{ from: "2020-01-01", anchor: A }],
    },
    {
      id: "c2",
      name: "2",
      members: [{ employeeId: "beni" }],
      rotations: [{ from: "2020-01-01", anchor: addDays(A, -4) }],
    },
  ],
  fixed: [],
  // Dudu is already covering Beni's afternoon on A+1.
  assignments: [
    {
      date: addDays(A, 1),
      slot: "afternoon",
      owner: "beni",
      filledBy: "dudu",
      reason: "vacation",
    },
  ],
  extras: [],
};

test("absence items include own shifts and shifts being covered, not rest days", () => {
  const items = absenceItems(team, "dudu", A, addDays(A, 1));
  assert.deepEqual(
    items.map((i) => [i.date, i.slot, i.owner, !!i.covering]),
    [
      [A, "morning", "dudu", false],
      [addDays(A, 1), "morning", "dudu", false],
      [addDays(A, 1), "afternoon", "beni", true],
    ],
  );
  assert.deepEqual(
    absenceItems(team, "dudu", addDays(A, 12), addDays(A, 15)),
    [],
  );
});

const offer = (candidate, status, expiresAt = "2099-01-01T00:00:00Z") => ({
  id: candidate + status,
  candidate,
  status,
  expiresAt,
});
const request = (over) => ({
  id: "r1",
  kind: "absence",
  reason: "vacation",
  requester: "dudu",
  partner: null,
  partnerStatus: null,
  status: "pending",
  from: A,
  to: addDays(A, 2),
  items: [
    { id: "i1", needsCover: true, offers: [offer("beni", "accepted")] },
    { id: "i2", needsCover: true, offers: [offer("beni", "pending")] },
    { id: "i3", needsCover: false, offers: [] },
  ],
  ...over,
});

test("status follows the request through backups and approval", () => {
  const r = request();
  assert.deepEqual(coverage(r), { needed: 2, covered: 1 });
  assert.equal(requestStatus(team, r).text, "ממתין לגיבויים (1/2)");
  assert.equal(canApprove(r), false);
  r.items[1].offers[0].status = "accepted";
  assert.equal(requestStatus(team, r).text, "ממתין לאישור מנהל סידור");
  assert.equal(canApprove(r), true);
  assert.equal(requestStatus(team, { ...r, status: "approved" }).text, "אושר");
  assert.equal(requestTitle(team, r), "היעדרות 6.12–8.12");
});

test("swap waits for the partner; a decline names them", () => {
  const swap = request({
    kind: "swap",
    partner: "beni",
    partnerStatus: "pending",
  });
  assert.equal(requestStatus(team, swap).text, "ממתין לתשובת בני");
  assert.equal(canApprove(swap), false);
  assert.equal(
    requestStatus(team, {
      ...swap,
      status: "cancelled",
      partnerStatus: "declined",
    }).text,
    "בני סירב",
  );
});

test("waiting for me: live offers only, one entry per swap", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const absence = request();
  const expired = request({
    id: "r2",
    items: [
      {
        id: "x",
        needsCover: true,
        offers: [offer("beni", "pending", "2026-11-30T00:00:00Z")],
      },
    ],
  });
  const swap = request({
    id: "r3",
    kind: "swap",
    partner: "beni",
    partnerStatus: "pending",
    items: [
      { id: "s1", needsCover: true, offers: [offer("beni", "pending")] },
      { id: "s2", needsCover: true, offers: [offer("beni", "pending")] },
    ],
  });
  const list = waitingForMe([absence, expired, swap], "beni", now);
  assert.deepEqual(
    list.map((w) => [w.request.id, !!w.partner]),
    [
      ["r1", false],
      ["r3", true],
    ],
  );
});
