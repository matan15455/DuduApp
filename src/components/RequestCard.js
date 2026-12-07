import React from "react";
import { Pressable, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { employeeName } from "../lib/team";
import { requestStatus, requestTitle } from "../lib/requests";
import { Card, Row, s, T } from "./ui";

const ICONS = {
  absence: "sun",
  swap: "repeat",
  giveaway: "gift",
  report: "thermometer",
  cancel: "x-circle",
};

export function StatusChip({ team, request }) {
  const { theme } = useApp();
  const status = requestStatus(team, request);
  const color = {
    ok: theme.accent,
    wait: theme.ink,
    bad: theme.danger,
    done: theme.muted,
  }[status.tone];
  return (
    <View
      style={{
        alignSelf: "flex-end",
        borderRadius: 10,
        borderWidth: 1,
        borderColor: color,
        paddingHorizontal: 8,
        paddingVertical: 2,
      }}
    >
      <T size={12} weight="bold" style={{ color }}>
        {status.text}
      </T>
    </View>
  );
}

export default function RequestCard({
  team,
  request,
  onPress,
  showRequester = false,
}) {
  const { theme } = useApp();
  return (
    <Pressable accessibilityRole="button" onPress={onPress}>
      <Card style={{ gap: 6 }}>
        <Row>
          <Feather
            name={ICONS[request.kind] || "file"}
            size={18}
            color={theme.accent}
          />
          <T weight="bold" style={s.grow} numberOfLines={1}>
            {showRequester ? `${employeeName(team, request.requester)} · ` : ""}
            {requestTitle(team, request)}
          </T>
          <Feather name="chevron-left" size={18} color={theme.muted} />
        </Row>
        <StatusChip team={team} request={request} />
      </Card>
    </Pressable>
  );
}
