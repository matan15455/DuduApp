import React from "react";
import { Pressable, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { META } from "../lib/schedule";
import { employeeName } from "../lib/team";
import { requestStatus, requestTitle } from "../lib/requests";
import { Card, Row, s, T } from "./ui";
import { Pill } from "./bits";

const LOOK = {
  absence: ["user-x", META.absent],
  swap: ["repeat", META.afternoon],
  giveaway: ["gift", META.afternoon],
  report: ["thermometer", META.special],
  cancel: ["x-circle", META.special],
};

export function StatusChip({ team, request }) {
  const status = requestStatus(team, request);
  return <Pill text={status.text} tone={status.tone} />;
}

export default function RequestCard({
  team,
  request,
  onPress,
  showRequester = false,
  onDelete = undefined,
  onLongPress = undefined,
}) {
  const { theme } = useApp();
  const [icon, meta] = LOOK[request.kind] || ["file", META.off];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={
        onLongPress ? "לחיצה ארוכה לביטול או מחיקה" : undefined
      }
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <Card style={{ gap: 8 }}>
        <Row>
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 14,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: meta.vividBg,
            }}
          >
            <Feather name={icon} size={20} color={meta.vividInk} />
          </View>
          <View style={[s.grow, { gap: 4 }]}>
            <T weight="bold" numberOfLines={1}>
              {showRequester
                ? `${employeeName(team, request.requester)} · `
                : ""}
              {requestTitle(team, request)}
            </T>
            <StatusChip team={team} request={request} />
          </View>
          {onDelete ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="מחק מהרשימה"
              hitSlop={10}
              onPress={onDelete}
            >
              <Feather name="trash-2" size={18} color={theme.muted} />
            </Pressable>
          ) : (
            <Feather name="chevron-left" size={18} color={theme.muted} />
          )}
        </Row>
      </Card>
    </Pressable>
  );
}
