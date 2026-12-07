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
import {
  claimEmployee,
  fetchSnapshot,
  publishChanges,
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
  const current = useRef(data),
    system = useColorScheme();
  const linked = !!data.team?.me;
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
  function refreshTeam() {
    if (!teamEnabled() || !current.current.team?.me) return Promise.resolve();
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
  }
  async function publish(ops, summary = "") {
    const version = await publishChanges(
      current.current.team.version,
      ops,
      summary,
    );
    await refreshTeam();
    return version;
  }
  useEffect(() => {
    if (!ready || !linked) return;
    refreshTeam();
    return watchVersion((version) => {
      if (version !== current.current.team?.version) refreshTeam();
    });
  }, [ready, linked]);
  useEffect(() => {
    if (!ready) return;
    registerRefresh().catch(() => {});
    const tick = () => setNow(new Date());
    const interval = setInterval(tick, 30000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      tick();
      refreshTeam();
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
      }}
    >
      {children}
    </Context.Provider>
  );
}
export const useApp = () => useContext(Context);
