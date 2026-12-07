import * as TaskManager from "expo-task-manager";
import * as BackgroundTask from "expo-background-task";
import { readData, saveData } from "./storage";
import { syncReminders } from "./notifications";
import { syncWidgets } from "./widgets";
import { fetchSnapshot, teamEnabled } from "./team";
const TASK = "refresh-shift-schedule";
TaskManager.defineTask(TASK, async () => {
  try {
    let data = await readData();
    if (teamEnabled() && data.team?.me)
      try {
        data = {
          ...data,
          team: await fetchSnapshot(),
          teamSyncedAt: Date.now(),
        };
        await saveData(data);
      } catch {
        /* Offline: reminders and widgets use the last saved snapshot. */
      }
    if (data.configured) {
      await syncReminders(data);
      syncWidgets(data);
    }
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});
export async function registerRefresh() {
  if (
    (await BackgroundTask.getStatusAsync()) ===
      BackgroundTask.BackgroundTaskStatus.Available &&
    !(await TaskManager.isTaskRegisteredAsync(TASK))
  )
    await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 720 });
}
