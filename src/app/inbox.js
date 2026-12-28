import React from "react";
import { Alert, Pressable } from "react-native";
import { router } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { Button, Card, Row, s, Screen, T } from "../components/ui";

const ICONS = {
  schedule: "calendar",
  published: "send",
  vacancy: "alert-triangle",
};

function ago(iso, now) {
  const minutes = Math.max(
    0,
    Math.round((now - new Date(iso).getTime()) / 60000),
  );
  if (minutes < 1) return "עכשיו";
  if (minutes < 60) return `לפני ${minutes} דק׳`;
  if (minutes < 24 * 60) return `לפני ${Math.round(minutes / 60)} שע׳`;
  return new Intl.DateTimeFormat("he-IL", {
    day: "numeric",
    month: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export default function Inbox() {
  const { inbox, readInbox, clearInbox, theme, now, notify } = useApp();
  const remove = (ids) => clearInbox(ids).catch((e) => notify(e.message));
  const items = inbox?.items || [];
  return (
    <Screen
      title="התראות"
      action={<Button title="סגור" onPress={() => router.back()} />}
    >
      {items.length > 0 && (
        <Row>
          {inbox?.unread > 0 && (
            <Button
              title="סמן הכל כנקרא"
              icon="check"
              style={s.grow}
              onPress={() => readInbox().catch((e) => notify(e.message))}
            />
          )}
          <Button
            title="נקה הכל"
            icon="trash-2"
            style={s.grow}
            onPress={() =>
              Alert.alert("למחוק את כל ההתראות?", "", [
                { text: "ביטול", style: "cancel" },
                {
                  text: "מחק",
                  style: "destructive",
                  onPress: () => remove(null),
                },
              ])
            }
          />
        </Row>
      )}
      {!items.length && <T muted>אין התראות.</T>}
      {items.map((n) => (
        <Pressable
          key={n.id}
          accessibilityRole="button"
          onPress={() => {
            if (!n.read) readInbox([n.id]).catch(() => {});
            if (typeof n.data?.request === "string")
              router.push({
                pathname: "/request",
                params: { id: n.data.request },
              });
            else if (typeof n.data?.day === "string")
              router.push({ pathname: "/day", params: { date: n.data.day } });
          }}
        >
          <Card
            style={{
              gap: 6,
              borderColor: n.urgent
                ? theme.danger
                : n.read
                  ? theme.line
                  : theme.accent,
              opacity: n.read ? 0.7 : 1,
            }}
          >
            <Row>
              <Feather
                name={ICONS[n.kind] || "bell"}
                size={18}
                color={n.urgent ? theme.danger : theme.accent}
              />
              <T weight="bold" style={s.grow}>
                {n.title}
              </T>
              <T size={12} muted>
                {ago(n.createdAt, now.getTime())}
              </T>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="מחק התראה"
                hitSlop={10}
                onPress={() => remove([n.id])}
              >
                <Feather name="trash-2" size={17} color={theme.muted} />
              </Pressable>
            </Row>
            <T>{n.body}</T>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
