import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AppState, useColorScheme } from "react-native";
import { initialData, iso, teamOf } from "../lib/schedule";
import { draftKey } from "../lib/ops";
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
  errorText,
  fetchDraft,
  fetchInbox,
  fetchRequests,
  fetchSnapshot,
  deleteNotifications,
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
  const draftQueue = useRef(Promise.resolve()),
    draftPending = useRef(0),
    localSeq = useRef(0);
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
          setError(errorText("WIDGETS"));
        }
        try {
          await syncReminders(data);
        } catch (e) {
          // A missing permission is the user's to fix; anything else is a code.
          if (active)
            setError(
              e.code === "permission" ? e.message : errorText("REMINDERS"),
            );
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
  /** Delete notifications (all when ids is null); the list updates at once. */
  async function clearInbox(ids = null) {
    setInbox((box) =>
      box
        ? {
            unread: ids
              ? box.items.filter((n) => !n.read && !ids.includes(n.id)).length
              : 0,
            items: ids ? box.items.filter((n) => !ids.includes(n.id)) : [],
          }
        : box,
    );
    try {
      await deleteNotifications(ids);
    } finally {
      await refreshInbox();
    }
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
  // Draft edits show at once (optimistic) and reach the server in order in
  // the background. While any are on their way, server refreshes wait, so a
  // stale copy never overwrites what the manager just did.
  function refreshDraft(force = false) {
    if (!current.current.team?.manager) return Promise.resolve();
    if (draftPending.current && !force) return Promise.resolve();
    return fetchDraft().then(
      (next) => {
        if (draftPending.current && !force) return;
        draftRef.current = next;
        setDraft(next);
      },
      () => {},
    );
  }
  function setLocalDraft(change) {
    const next = change(draftRef.current || { version: null, ops: [] });
    draftRef.current = next;
    setDraft(next);
  }
  /** Runs draft writes one after another; refreshes once all are done. */
  function enqueueDraft(task) {
    draftPending.current++;
    const run = draftQueue.current
      .catch(() => {})
      .then(task)
      .catch(async (e) => {
        // Show the server's real state again, then report the failure.
        draftPending.current = 0;
        await refreshDraft(true);
        throw e;
      })
      .finally(() => {
        if (draftPending.current > 0) draftPending.current--;
        if (!draftPending.current) refreshDraft(true);
      });
    draftQueue.current = run;
    return run;
  }
  /** Publish ops directly (urgent changes). */
  async function publish(ops, summary = "") {
    await draftQueue.current.catch(() => {});
    try {
      return await publishChanges(current.current.team.version, ops, summary);
    } finally {
      await Promise.all([refreshTeam(), refreshDraft(true)]);
    }
  }
  function addDraft(ops) {
    setLocalDraft((d) => {
      let list = d.ops;
      for (const op of ops) {
        const key = draftKey(op);
        if (key) list = list.filter((x) => draftKey(x.op) !== key);
        list = [
          ...list,
          {
            id: `local-${++localSeq.current}`,
            op,
            author: me,
            stale: false,
            local: true,
          },
        ];
      }
      return { ...d, ops: list };
    });
    return enqueueDraft(() => addToDraft(ops));
  }
  function removeDraft(ids) {
    const gone = (draftRef.current?.ops || []).filter((x) =>
      ids.includes(x.id),
    );
    setLocalDraft((d) => ({
      ...d,
      ops: d.ops.filter((x) => !ids.includes(x.id)),
    }));
    return enqueueDraft(async () => {
      let real = gone.filter((x) => !x.local).map((x) => x.id);
      // Items added a moment ago have no server id yet: find them by key.
      const keys = new Set(
        gone.filter((x) => x.local).map((x) => draftKey(x.op)),
      );
      if (keys.size) {
        const server = await fetchDraft();
        real = [
          ...real,
          ...server.ops
            .filter((x) => keys.has(draftKey(x.op)))
            .map((x) => x.id),
        ];
      }
      if (real.length) await removeFromDraft(real);
    });
  }
  /** Publish the draft (or only the given items). */
  async function publishFromDraft(ids = null, summary = "") {
    await draftQueue.current.catch(() => {});
    try {
      return await publishDraft(current.current.team.version, ids, summary);
    } finally {
      await Promise.all([refreshTeam(), refreshDraft(true)]);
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
        syncReminders(current.current).catch((e) =>
          setError(
            e.code === "permission" ? e.message : errorText("REMINDERS"),
          ),
        );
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
        clearInbox,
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
