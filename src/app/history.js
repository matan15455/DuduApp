// Manager: who changed what, when, and what it was before.
import React, { useEffect, useState } from "react";
import { ActivityIndicator } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useApp } from "../state/AppProvider";
import { fetchHistory } from "../services/team";
import { employeeName } from "../lib/team";
import { describeAudit } from "../lib/ops";
import { Button, Card, Row, s, Screen, T } from "../components/ui";

export default function History() {
  const params = useLocalSearchParams();
  const key = typeof params.key === "string" ? params.key : null;
  const { team } = useApp();
  const [rows, setRows] = useState(null),
    [error, setError] = useState("");
  useEffect(() => {
    fetchHistory(key).then(setRows, (e) => setError(e.message));
  }, [key]);
  if (!team?.manager) return null;
  const time = (iso) =>
    new Intl.DateTimeFormat("he-IL", {
      day: "numeric",
      month: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  return (
    <Screen
      title="היסטוריית שינויים"
      subtitle={key ? "למשמרת הזו" : "השינויים האחרונים בסידור"}
      action={<Button title="סגור" onPress={() => router.back()} />}
    >
      {!rows && !error && <ActivityIndicator />}
      {!!error && <T>{error}</T>}
      {rows?.length === 0 && <T muted>אין שינויים עדיין.</T>}
      {rows?.map((a) => {
        const d = describeAudit(team, a);
        return (
          <Card key={a.id} style={{ gap: 4 }}>
            {!!d.when && (
              <T size={13} muted weight="bold">
                {d.when}
              </T>
            )}
            <T weight="bold">{d.text}</T>
            {!!d.was && (
              <T size={14} muted>
                היה: {d.was}
              </T>
            )}
            <Row>
              <T size={12} muted style={s.grow}>
                {employeeName(team, a.actor) || "מערכת"}
                {a.summary ? ` · ${a.summary}` : ""}
              </T>
              <T size={12} muted>
                {time(a.at)}
              </T>
            </Row>
          </Card>
        );
      })}
    </Screen>
  );
}
