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

/** Calls onVersion whenever anyone publishes. Returns an unsubscribe. */
export function watchVersion(onVersion) {
  if (!supabase) return () => {};
  const channel = supabase
    .channel("sync-state")
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "sync_state" },
      (payload) => onVersion(Number(payload.new.version)),
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}
