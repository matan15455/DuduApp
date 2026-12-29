import React from "react";
import { Pressable, View } from "react-native";
import { Redirect, Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../../state/AppProvider";
import { T } from "../../components/ui";
import { waitingForMe } from "../../lib/requests";
const tabs = {
  index: ["לוח", "calendar"],
  team: ["צוות", "users"],
  requests: ["בקשות", "inbox"],
  manage: ["ניהול", "clipboard"],
  check: ["האם אני פנוי", "search"],
  share: ["שיתוף", "share"],
  settings: ["הגדרות", "settings"],
};
function TabBar({ state, emitter, navigateToTab }) {
  const { theme, team, requests, now } = useApp(),
    insets = useSafeAreaInsets();
  // Team mode: team and requests tabs; "am I free" and share move into the
  // calendar header. Managers have no separate tab: requests are under
  // "בקשות", the draft on the team board, employees and history in settings.
  const hidden = (name) =>
    (["team", "requests"].includes(name) && !team) ||
    name === "manage" ||
    (["share", "check"].includes(name) && !!team);
  const badges = {
    requests: team
      ? waitingForMe(requests?.mine || [], team.me, now).length +
        (team.manager
          ? (requests?.open || []).filter(
              (r) => r.status === "pending" && r.requester !== team.me,
            ).length
          : 0)
      : 0,
  };
  return (
    <View
      style={{
        direction: "ltr",
        flexDirection: "row-reverse",
        paddingTop: 6,
        paddingHorizontal: 6,
        paddingBottom: Math.max(insets.bottom, 10),
        backgroundColor: theme.surface,
        borderTopColor: theme.line,
        borderTopWidth: 1,
      }}
    >
      {state.routes
        .filter((route) => !hidden(route.name))
        .map((route) => {
          const index = state.routes.indexOf(route);
          const active = state.index === index,
            [label, icon] = tabs[route.name];
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: active }}
              onPress={() => {
                const event = emitter.emit({
                  type: "tabPress",
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!active && !event.defaultPrevented)
                  navigateToTab(route.key);
              }}
              style={{
                flex: 1,
                alignItems: "center",
                justifyContent: "center",
                minHeight: 52,
                gap: 3,
                borderRadius: 14,
                backgroundColor: active ? theme.accentSoft : "transparent",
              }}
            >
              <View>
                <Feather
                  name={icon}
                  size={21}
                  color={active ? theme.accent : theme.muted}
                />
                {badges[route.name] > 0 && (
                  <View
                    style={{
                      position: "absolute",
                      top: -5,
                      right: -12,
                      minWidth: 18,
                      height: 18,
                      paddingHorizontal: 4,
                      borderRadius: 9,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: theme.danger,
                    }}
                  >
                    <T size={11} weight="bold" style={{ color: "#FFF" }}>
                      {badges[route.name] > 99 ? "99+" : badges[route.name]}
                    </T>
                  </View>
                )}
              </View>
              <T
                size={12}
                weight="bold"
                style={{ color: active ? theme.accent : theme.muted }}
              >
                {label}
              </T>
            </Pressable>
          );
        })}
    </View>
  );
}
export default function TabLayout() {
  const { data, teamEnabled, team } = useApp();
  if (teamEnabled && !team) return <Redirect href="/who" />;
  if (!data.configured) return <Redirect href="/onboarding" />;
  return (
    <Tabs
      // expo-router 58 types mark the optional navigator id as required.
      id={undefined}
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="team" />
      <Tabs.Screen name="requests" />
      <Tabs.Screen name="manage" />
      <Tabs.Screen name="check" />
      <Tabs.Screen name="share" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}
