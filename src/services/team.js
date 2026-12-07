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
  dev_mode_off: "בחירת משתמש כבויה. פנה לאחראי.",
  forbidden: "הפעולה זמינה לאחראים בלבד.",
  version_conflict: "הסידור עודכן בינתיים. רענן ונסה שוב.",
  unknown_employee: "העובד לא נמצא.",
  past_rotation: "אפשר לשנות סבב רק מהיום והלאה.",
  empty_draft: "אין שינויים בטיוטה.",
  unknown_extra: "המשמרת המיוחדת כבר הוסרה.",
  last_manager: "חייב להישאר לפחות אחראי משמרות פעיל אחד.",
};

async function call(fn, args) {
  if (!supabase) throw new TeamError("disabled", "השרת לא מוגדר.");
  const { data: session } = await supabase.auth.getSession();
  if (!session.session) {
    const { error } = await supabase.auth.signInAnonymously();
    if (error) throw new TeamError("offline", "אין חיבור לשרת.");
  }
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    const code = errorCode(error);
    throw new TeamError(
      code || "offline",
      messages[code] || "אין חיבור לשרת. נסה שוב בעוד רגע.",
    );
  }
  return data;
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
export const registerPushToken = (token, platform) =>
  call("register_push_token", { p_token: token, p_platform: platform });
/** Managers: audit rows, newest first, optionally for one key. */
export const fetchHistory = (key = null) => call("history", { p_key: key });
export const fetchEmployeesAdmin = () => call("employees_admin");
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

/**
 * Calls onChange({version, draftVersion}) whenever anyone publishes or edits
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
        }),
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}
