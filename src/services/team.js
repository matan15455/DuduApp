// Team backend calls. Every read goes through team_snapshot() and every write
// through an RPC; see supabase/migrations.
import { supabase } from "./supabase";

export const teamEnabled = () => supabase !== null;

/** Server error code raised by our SQL functions (e.g. "not_linked"). */
export const errorCode = (error) =>
  /^[a-z_]+$/.test(error?.message || "") ? error.message : "";

export class TeamError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const messages = {
  not_linked: "המכשיר לא מקושר לעובד. בחר מי אתה.",
  dev_mode_off: "בחירת משתמש כבויה. פנה למנהל הסידור.",
  forbidden: "הפעולה זמינה למנהלי סידור עבודה בלבד.",
  version_conflict: "הסידור עודכן בינתיים. רענן ונסה שוב.",
  unknown_employee: "העובד לא נמצא.",
  past_rotation: "אפשר לשנות סבב רק מהיום והלאה.",
  empty_draft: "אין שינויים בטיוטה.",
  unknown_extra: "המשמרת המיוחדת כבר הוסרה.",
  last_manager: "חייב להישאר לפחות מנהל סידור עבודה פעיל אחד.",
  bad_type: "סוג משמרת לא מוכר.",
  bad_hours: "שעות לא תקינות. לכל משמרת צריך שעת התחלה וסיום שונות.",
  nothing_to_request: "אין משמרות בתאריכים שנבחרו.",
  past_date: "אי אפשר לבקש על תאריך שעבר.",
  reason_required: "בחר סיבה.",
  partner_required: "בחר עם מי.",
  forbidden_item: "אפשר לבקש רק על המשמרות שלך.",
  swap_needs_own_shift: "בהחלפה צריך לבחור גם משמרת שלך.",
  self_backup: "אי אפשר לגבות את עצמך.",
  already_covered: "מישהו אחר כבר הסכים לגבות את המשמרת הזו.",
  offer_closed: "הבקשה כבר לא פתוחה.",
  offer_expired: "תוקף הבקשה פג.",
  request_closed: "הבקשה כבר טופלה.",
  missing_backup: "יש משמרות שעדיין אין להן מגבה שהסכים.",
  partner_pending: "ממתין לתשובת העובד השני.",
  own_request: "בקשה שלך מאשר מנהל הסידור השני.",
  cancel_pending: "כבר נשלחה בקשת ביטול.",
  no_candidates: "בחר לפחות עובד אחד.",
  unknown_request: "הבקשה לא נמצאה.",
};

async function call(fn, args) {
  if (!supabase) throw new TeamError("disabled", "השרת לא מוגדר.");
  const { data: session } = await supabase.auth.getSession();
  if (!session.session) {
    const { error } = await supabase.auth.signInAnonymously();
    if (error) throw new TeamError("offline", "אין חיבור לשרת.");
  }
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw describeError(error);
  return data;
}

/**
 * Tell apart: our own error codes, a server missing newer SQL migrations, a
 * real network failure, and anything else (shown as the server said it).
 */
function describeError(error) {
  const code = errorCode(error);
  if (messages[code]) return new TeamError(code, messages[code]);
  // A function or operation the server does not know yet.
  if (
    code === "unknown_op" ||
    error.code === "PGRST202" ||
    /could not find the function/i.test(error.message || "")
  )
    return new TeamError(
      "outdated_server",
      "השרת לא מעודכן. צריך להריץ ב־Supabase את קבצי ה־SQL החדשים (supabase/migrations).",
    );
  if (/network|fetch|timeout|hostname/i.test(error.message || ""))
    return new TeamError("offline", "אין חיבור לשרת. נסה שוב בעוד רגע.");
  return new TeamError(code || "server", `שגיאת שרת: ${error.message}`);
}

/** The signed-in session's JWT, for the import Worker. */
export async function accessToken() {
  const { data } = (await supabase?.auth.getSession()) || { data: null };
  if (!data?.session) throw new TeamError("offline", "אין חיבור לשרת.");
  return data.session.access_token;
}

/** Active employees, for the development "who are you" picker. */
export const fetchRoster = () => call("dev_roster");
export const claimEmployee = (id) =>
  call("dev_claim_employee", { p_employee: id });
export const fetchSnapshot = () => call("team_snapshot");
/** Managers only. Resolves to the new schedule version. */
export const publishChanges = (expected, ops, summary = "") =>
  call("publish_changes", {
    p_expected: expected,
    p_ops: ops,
    p_summary: summary,
  });

/** Managers only: the shared draft, {version, ops: [{id, op, author, stale}]}. */
export const fetchDraft = () => call("draft_snapshot");
export const addToDraft = (ops) => call("draft_add", { p_ops: ops });
export const removeFromDraft = (ids) => call("draft_remove", { p_ids: ids });
/** Publishes the given draft items, or the whole draft when ids is null. */
export const publishDraft = (expected, ids = null, summary = "") =>
  call("publish_draft", {
    p_expected: expected,
    p_ids: ids,
    p_summary: summary,
  });

/** {unread, items: [{id, kind, title, body, data, urgent, createdAt, read}]} */
export const fetchInbox = () => call("my_notifications");
export const markRead = (ids = null) =>
  call("mark_notifications_read", { p_ids: ids });
/** Delete my notifications (all when ids is null). */
export const deleteNotifications = (ids = null) =>
  call("delete_notifications", { p_ids: ids });
/** Clear finished requests from my list (all of them when ids is null). */
export const dismissRequests = (ids = null) =>
  call("dismiss_requests", { p_ids: ids });
export const registerPushToken = (token, platform) =>
  call("register_push_token", { p_token: token, p_platform: platform });
/** Managers: audit rows, newest first, optionally for one key. */
export const fetchHistory = (key = null) => call("history", { p_key: key });
export const fetchEmployeesAdmin = () => call("employees_admin");
/** Managers: hours for every shift type ({morning: [start, end], ...}). */
export const saveHours = (hours) =>
  call("settings_save_hours", { p_hours: hours });
export const saveEmployee = ({ id = null, name, role, active, aliases }) =>
  call("employee_save", {
    p_id: id,
    p_name: name,
    p_role: role,
    p_active: active,
    p_aliases: aliases,
  });
export const setCrewMember = (employee, crew, from) =>
  call("crew_member_set", { p_employee: employee, p_crew: crew, p_from: from });

/** {version, mine: Request[], open: Request[] (managers)} */
export const fetchRequests = () => call("requests_snapshot");
export const submitRequest = ({
  kind,
  from,
  to,
  items,
  partner = null,
  reason = "",
  note = "",
}) =>
  call("submit_request", {
    p_kind: kind,
    p_from: from,
    p_to: to,
    p_items: items,
    p_partner: partner,
    p_reason: reason,
    p_note: note,
  });
export const offerBackup = (item, candidates) =>
  call("offer_backup", { p_item: item, p_candidates: candidates });
/** The swap partner agrees (or not), even when nothing of theirs is offered. */
export const respondSwap = (request, accept) =>
  call("respond_swap", { p_request: request, p_accept: accept });
export const respondOffer = (offer, accept) =>
  call("respond_offer", { p_offer: offer, p_accept: accept });
export const approveRequest = (id, self = false, note = "") =>
  call("approve_request", { p_id: id, p_self: self, p_note: note });
export const rejectRequest = (id, note = "") =>
  call("reject_request", { p_id: id, p_note: note });
export const cancelRequest = (id, note = "") =>
  call("cancel_request", { p_id: id, p_note: note });

/**
 * Calls onChange({version, draftVersion, requestsVersion}) whenever anyone publishes or edits
 * the draft. Returns an unsubscribe.
 */
export function watchVersion(onChange) {
  if (!supabase) return () => {};
  const channel = supabase
    .channel("sync-state")
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "sync_state" },
      (payload) =>
        onChange({
          version: Number(payload.new.version),
          draftVersion: Number(payload.new.draft_version),
          requestsVersion: Number(payload.new.requests_version),
        }),
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}
