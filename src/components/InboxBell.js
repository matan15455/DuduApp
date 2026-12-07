import React from "react";
import { Pressable, View } from "react-native";
import { router } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { T } from "./ui";

/** Bell with unread count; opens the notifications screen. */
export default function InboxBell() {
  const { inbox, theme } = useApp();
  if (!inbox) return null;
  const unread = inbox.unread;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={unread ? `התראות, ${unread} חדשות` : "התראות"}
      onPress={() => router.push("/inbox")}
      hitSlop={8}
      style={{
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: theme.surface,
        borderWidth: 1,
        borderColor: theme.line,
      }}
    >
      <Feather name="bell" size={20} color={theme.ink} />
      {unread > 0 && (
        <View
          style={{
            position: "absolute",
            top: -3,
            right: -3,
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
            {unread > 99 ? "99+" : unread}
          </T>
        </View>
      )}
    </Pressable>
  );
}
