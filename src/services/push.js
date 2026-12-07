import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { AndroidImportance, IosAuthorizationStatus } from "expo-notifications";
import { registerPushToken } from "./team";

/**
 * Registers this device for team push notifications. With prompt=false it
 * never asks for permission (used on every launch); with prompt=true it asks
 * once (right after the user picks who they are).
 */
export async function registerForPush({ prompt = false } = {}) {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return false;
  // Android needs channels before asking for permission or a token.
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("team", {
      name: "עדכוני סידור",
      importance: AndroidImportance.DEFAULT,
    });
    await Notifications.setNotificationChannelAsync("urgent", {
      name: "חוסר במשמרת",
      importance: AndroidImportance.MAX,
    });
  }
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && prompt && permission.canAskAgain)
    permission = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowSound: true, allowBadge: false },
    });
  const allowed =
    permission.granted ||
    permission.ios?.status === IosAuthorizationStatus.PROVISIONAL;
  if (!allowed) return false;
  const projectId =
    Constants?.expoConfig?.extra?.eas?.projectId ??
    Constants?.easConfig?.projectId;
  const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  await registerPushToken(token, Platform.OS);
  return true;
}
