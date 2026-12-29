// Manager: the team's people, roles and crews.
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable } from "react-native";
import { router } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { fetchEmployeesAdmin } from "../services/team";
import { crewLabel, crewOf } from "../lib/team";
import { Button, Card, Row, s, Screen, T } from "../components/ui";

export default function Employees() {
  const { team, today, theme } = useApp();
  const [people, setPeople] = useState(null),
    [error, setError] = useState("");
  // Refetch when the schedule version changes (e.g. after saving).
  const version = team?.version;
  useEffect(() => {
    fetchEmployeesAdmin().then(setPeople, (e) => setError(e.message));
  }, [version]);
  if (!team?.manager) return null;
  return (
    <Screen
      title="עובדים"
      action={<Button title="סגור" onPress={() => router.back()} />}
    >
      <Button
        title="הוסף עובד"
        icon="user-plus"
        onPress={() => router.push("/employee")}
      />
      {!people && !error && <ActivityIndicator />}
      {!!error && <T>{error}</T>}
      {people?.map((e) => (
        <Pressable
          key={e.id}
          accessibilityRole="button"
          onPress={() =>
            router.push({ pathname: "/employee", params: { id: e.id } })
          }
        >
          <Card style={{ gap: 4, opacity: e.active ? 1 : 0.55 }}>
            <Row>
              <T size={18} weight="bold" style={s.grow}>
                {e.name}
              </T>
              <Feather name="chevron-left" size={18} color={theme.muted} />
            </Row>
            <T muted>
              {[
                e.role === "manager" ? "מנהל סידור עבודה" : "עובד",
                crewLabel(crewOf(team, e.id, today)) || "ללא משמרת",
                e.active ? "" : "לא פעיל",
              ]
                .filter(Boolean)
                .join(" · ")}
            </T>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
