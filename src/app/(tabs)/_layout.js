import React from "react";
import { Pressable, View } from "react-native";
import { Redirect, Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../../state/AppProvider";
import { T } from "../../components/ui";
import { attentionCount } from "../../lib/ops";
const tabs = {
  index: ["לוח", "calendar"],
  team: ["צוות", "users"],
  manage: ["ניהול", "clipboard"],
  check: ["האם אני פנוי", "search"],
  share: ["שיתוף", "share"],
  settings: ["הגדרות", "settings"],
};
function TabBar({ state, emitter, navigateToTab }) {
  const { theme, team, draft, today } = useApp(),
    insets = useSafeAreaInsets();
  // Team mode: team tab for all, manage for managers; share moves into the
  // calendar header to keep the bar at five tabs.
  const hidden = (name) =>
    (name === "team" && !team) ||
    (name === "manage" && !team?.manager) ||
    (name === "share" && !!team);
  const badge = attentionCount(team, draft, today);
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
                {route.name === "manage" && badge > 0 && (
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
                      {badge > 99 ? "99+" : badge}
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
      <Tabs.Screen name="manage" />
      <Tabs.Screen name="check" />
      <Tabs.Screen name="share" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}
