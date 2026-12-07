import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AppState, useColorScheme } from "react-native";
import { initialData, iso, teamOf } from "../lib/schedule";
import { dark, light } from "../theme";
import { readData, saveData } from "../services/storage";
import { syncReminders } from "../services/notifications";
import { syncWidgets } from "../services/widgets";
import { registerRefresh } from "../services/background";
import * as Notifications from "expo-notifications";
import { registerForPush } from "../services/push";
import {
  addToDraft,
  claimEmployee,
  fetchDraft,
  fetchInbox,
  fetchRequests,
  fetchSnapshot,
  markRead,
  publishChanges,
  publishDraft,
  removeFromDraft,
  teamEnabled,
  watchVersion,
} from "../services/team";

const Context = createContext(null);
export function AppProvider({ children }) {
  const [data, setData] = useState(initialData),
    [ready, setReady] = useState(false),
    [loadError, setLoadError] = useState(false);
  const [error, setError] = useState(""),
    [toast, setToast] = useState(""),
    [now, setNow] = useState(new Date());
  // idle | ok | offline — result of the last team snapshot fetch.
  const [teamStatus, setTeamStatus] = useState("idle");
  // Managers only: the shared draft {version, ops}.
  const [draft, setDraft] = useState(null);
  // {version, mine, open} — requests involving me (open: all, for managers).
  const [requests, setRequests] = useState(null);
  const requestsRef = useRef(null);
  const current = useRef(data),
    draftRef = useRef(null),
    system = useColorScheme();
  const me = data.team?.me || null,
    manager = !!data.team?.manager;
  // {unread, items} — this employee's notifications.
  const [inbox, setInbox] = useState(null);
  useEffect(() => {
    current.current = data;
  }, [data]);
  const theme = (
    data.theme === "system" ? system === "dark" : data.theme === "dark"
  )
    ? dark
    : light;
  async function load() {
    try {
      setData(await readData());
      setLoadError(false);
      setReady(true);
    } catch {
      setLoadError(true);
    }
  }
  useEffect(() => {
    readData()
      .then((saved) => {
        setData(saved);
        setReady(true);
      })
      .catch(() => setLoadError(true));
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 2800);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!ready || !data.configured) return;
    let active = true;
    saveData(data)
      .then(async () => {
        if (!active) return;
        setError("");
        try {
          syncWidgets(data);
        } catch {
          setError("עדכון הווידג׳טים נכשל. נסה לפתוח שוב את האפליקציה.");
        }
        try {
          await syncReminders(data);
        } catch (e) {
          if (active) setError(e.message || "לא הצלחנו לעדכן את התזכורות.");
        }
      })
      .catch(() => {
        if (active)
          setError("השמירה במכשיר נכשלה. השאר את האפליקציה פתוחה ונסה שוב.");
      });
    return () => {
      active = false;
    };
  }, [data, ready]);
  // State is only set in the promise callbacks, never synchronously, so this
  // is safe to start from an effect.
  function refreshInbox() {
    if (!current.current.team?.me) return Promise.resolve();
    return fetchInbox().then(setInbox, () => {});
  }
  function refreshTeam() {
    if (!teamEnabled() || !current.current.team?.me) return Promise.resolve();
    // Publishing creates notifications, so the inbox follows the schedule.
    refreshInbox();
    return fetchSnapshot().then(
      (team) => {
        setData((d) => ({ ...d, team, teamSyncedAt: Date.now() }));
        setTeamStatus("ok");
      },
      (e) => {
        // The server no longer knows this device: back to "who are you".
        if (e.code === "not_linked") setData((d) => ({ ...d, team: null }));
        setTeamStatus("offline");
      },
    );
  }
  async function linkEmployee(id) {
    await claimEmployee(id);
    const team = await fetchSnapshot();
    setData((d) => ({
      ...d,
      team,
      teamSyncedAt: Date.now(),
      configured: true,
    }));
    setTeamStatus("ok");
    setInbox(await fetchInbox().catch(() => null));
    // Ask once, right after choosing who you are; failures are not fatal.
    registerForPush({ prompt: true }).catch(() => {});
  }
  async function readInbox(ids = null) {
    await markRead(ids);
    await refreshInbox();
  }
  function refreshRequests() {
    if (!current.current.team?.me) return Promise.resolve();
    return fetchRequests().then(
      (next) => {
        requestsRef.current = next;
        setRequests(next);
      },
      () => {},
    );
  }
  /**
   * Runs a request action (submit, answer, approve…), then refreshes what it
   * can change: requests, notifications, and the schedule (approvals and
   * sickness reports publish).
   */
  async function requestAction(action) {
    try {
      return await action();
    } finally {
      await Promise.all([refreshRequests(), refreshTeam()]);
    }
  }
  function refreshDraft() {
    if (!current.current.team?.manager) return Promise.resolve();
    return fetchDraft().then(
      (next) => {
        draftRef.current = next;
        setDraft(next);
      },
      () => {},
    );
  }
  /** Publish ops directly (urgent changes). */
  async function publish(ops, summary = "") {
    try {
      return await publishChanges(current.current.team.version, ops, summary);
    } finally {
      await Promise.all([refreshTeam(), refreshDraft()]);
    }
  }
  async function addDraft(ops) {
    await addToDraft(ops);
    await refreshDraft();
  }
  async function removeDraft(ids) {
    await removeFromDraft(ids);
    await refreshDraft();
  }
  /** Publish the draft (or only the given items). */
  async function publishFromDraft(ids = null, summary = "") {
    try {
      return await publishDraft(current.current.team.version, ids, summary);
    } finally {
      await Promise.all([refreshTeam(), refreshDraft()]);
    }
  }
  useEffect(() => {
    if (!ready || !me) return;
    refreshTeam();
    refreshDraft();
    refreshRequests();
    registerForPush().catch(() => {});
    const unwatch = watchVersion(
      ({ version, draftVersion, requestsVersion }) => {
        if (version !== current.current.team?.version) refreshTeam();
        if (draftVersion !== draftRef.current?.version) refreshDraft();
        if (requestsVersion !== requestsRef.current?.version) {
          refreshRequests();
          refreshInbox();
        }
      },
    );
    // A push arriving while the app is open means something changed.
    const received = Notifications.addNotificationReceivedListener(() => {
      refreshTeam();
      refreshRequests();
    });
    return () => {
      unwatch();
      received.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh functions read refs only
  }, [ready, me, manager]);
  useEffect(() => {
    if (!ready) return;
    registerRefresh().catch(() => {});
    const tick = () => setNow(new Date());
    const interval = setInterval(tick, 30000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      tick();
      refreshTeam();
      refreshRequests();
      if (current.current.configured) {
        try {
          syncWidgets(current.current);
        } catch {
          /* Foreground persistence retries synchronization. */
        }
        syncReminders(current.current).catch((e) => setError(e.message));
      }
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshTeam reads refs only
  }, [ready]);
  const update = (fn) =>
    setData((prev) =>
      typeof fn === "function" ? fn(prev) : { ...prev, ...fn },
    );
  const editDay = (day, fn) =>
    setData((prev) => ({
      ...prev,
      overrides: { ...prev.overrides, [day]: fn(prev.overrides[day] || {}) },
    }));
  return (
    <Context.Provider
      value={{
        data,
        update,
        editDay,
        ready,
        loadError,
        retryLoad: load,
        theme,
        now,
        today: iso(now),
        error,
        toast,
        notify: setToast,
        retrySave: () => setData((d) => ({ ...d })),
        teamEnabled: teamEnabled(),
        team: teamOf(data),
        teamStatus,
        refreshTeam,
        linkEmployee,
        publish,
        draft: manager ? draft : null,
        inbox: me ? inbox : null,
        requests: me ? requests : null,
        refreshRequests,
        requestAction,
        readInbox,
        addDraft,
        removeDraft,
        publishFromDraft,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export const useApp = () => useContext(Context);
