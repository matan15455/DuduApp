// Requests in the app: building items from the schedule and describing state.
// The server (supabase/migrations/*_requests.sql) enforces the rules.
import { shortDate } from "./schedule.js";
import { absenceImpact, employeeName, positions } from "./team.js";

export const ABSENCE_REASONS = {
  vacation: "היעדרות",
  reserve: "מילואים",
  other: "היעדרות",
};
export const REPORT_REASONS = { sick: "מחלה", reserve: "קריאה למילואים" };

/**
 * Shifts an employee would miss between two dates: their own positions and
 * positions they are currently covering for someone else.
 */
export function absenceItems(team, id, from, to) {
  return absenceImpact(team, id, from, to).flatMap((d) => [
    ...d.positions.map((p) => ({
      date: p.day,
      slot: p.slot,
      owner: p.owner,
      needsCover: p.needsCover,
      covering: false,
    })),
    // A covered shift's `covering` holds the owner's id.
    ...d.covering.map((s) => ({
      date: s.day,
      slot: s.slot,
      owner: s.covering,
      needsCover: true,
      covering: true,
    })),
  ]);
}

/** One of the employee's own shifts on a day, as a request item. */
export function ownItem(team, id, day) {
  const p = positions(team, day).find(
    (x) => x.owner === id && x.filledBy === id,
  );
  return p
    ? { date: day, slot: p.slot, owner: id, needsCover: p.needsCover }
    : null;
}

const range = (r) =>
  r.to && r.to !== r.from
    ? `${shortDate(r.from)}–${shortDate(r.to)}`
    : shortDate(r.from);

export function requestTitle(team, r) {
  const name = (id) => employeeName(team, id);
  switch (r.kind) {
    case "absence":
      return `${ABSENCE_REASONS[r.reason] || "היעדרות"} ${range(r)}`;
    case "swap":
      return `החלפה עם ${name(r.partner)}`;
    case "giveaway":
      return `מסירת משמרת ל${name(r.partner)} · ${range(r)}`;
    case "report":
      return `${REPORT_REASONS[r.reason] || "דיווח"} · ${range(r)}`;
    case "cancel":
      return `בקשת ביטול · ${range(r)}`;
    default:
      return "בקשה";
  }
}

const accepted = (item) => item.offers.find((o) => o.status === "accepted");

/** How many shifts that need cover already have a backup who agreed. */
export function coverage(r) {
  const needed = r.items.filter((i) => i.needsCover);
  return { needed: needed.length, covered: needed.filter(accepted).length };
}

/** Status line and tone (ok | wait | bad | done) for a request. */
export function requestStatus(team, r) {
  if (r.status === "approved")
    return r.kind === "report" ? reportStatus(r) : { text: "אושר", tone: "ok" };
  if (r.status === "rejected") return { text: "נדחה", tone: "bad" };
  if (r.status === "cancelled")
    return {
      text:
        r.partnerStatus === "declined"
          ? `${employeeName(team, r.partner)} סירב`
          : "בוטל",
      tone: "done",
    };
  if (r.kind === "swap" || r.kind === "giveaway")
    if (r.partnerStatus !== "accepted")
      return {
        text: `ממתין לתשובת ${employeeName(team, r.partner)}`,
        tone: "wait",
      };
  if (r.kind === "absence") {
    const c = coverage(r);
    if (c.covered < c.needed)
      return {
        text: `ממתין לגיבויים (${c.covered}/${c.needed})`,
        tone: "wait",
      };
  }
  return { text: "ממתין לאישור מנהל סידור", tone: "wait" };
}

function reportStatus(r) {
  const c = coverage(r);
  return c.covered < c.needed
    ? { text: `דווח · חסרים ${c.needed - c.covered} מגבים`, tone: "bad" }
    : { text: "דווח · יש מגבים", tone: "ok" };
}

/** Whether a manager can approve now (all cover agreed, partner agreed). */
export function canApprove(r) {
  if (r.status !== "pending") return false;
  if (
    (r.kind === "swap" || r.kind === "giveaway") &&
    r.partnerStatus !== "accepted"
  )
    return false;
  if (r.kind === "absence") {
    const c = coverage(r);
    return c.covered === c.needed;
  }
  return r.kind !== "report";
}

/**
 * What waits for this employee's answer: backup offers, and swaps/handovers
 * where they are the partner (one entry per request, answered as a whole).
 */
export function waitingForMe(requests, me, now = new Date()) {
  const out = [];
  for (const r of requests) {
    if (
      (r.kind === "swap" || r.kind === "giveaway") &&
      r.partner === me &&
      r.status === "pending" &&
      r.partnerStatus === "pending"
    ) {
      out.push({ request: r, item: r.items[0], offer: null, partner: true });
      continue;
    }
    const open =
      r.status === "pending" ||
      (r.kind === "report" && r.status === "approved");
    if (!open || r.kind === "swap" || r.kind === "giveaway") continue;
    for (const item of r.items)
      for (const offer of item.offers)
        if (
          offer.candidate === me &&
          offer.status === "pending" &&
          new Date(offer.expiresAt) > now
        )
          out.push({ request: r, item, offer, partner: false });
  }
  return out;
}
