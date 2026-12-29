// Development identity picker: the device chooses which employee it is.
// Replaced by real sign-in before the team uses the app (design doc §7).
import React, { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { router } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { fetchRoster } from "../services/team";
import { Button, Card, Row, Screen, T } from "../components/ui";

export default function Who() {
  const { linkEmployee, team, theme } = useApp();
  const [roster, setRoster] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState("");
  const fetch = () =>
    fetchRoster().then(
      (list) => {
        setRoster(list);
        setError("");
      },
      (e) => setError(e.message),
    );
  const load = () => {
    setError("");
    fetch();
  };
  useEffect(() => {
    fetch();
  }, []);
  return (
    <Screen
      title="מי אתה?"
      subtitle="בחר את השם שלך כדי לראות את הסידור שלך ושל הצוות."
    >
      <Card style={{ borderColor: theme.accent }}>
        <Row>
          <Feather name="tool" size={18} color={theme.accent} />
          <T size={14} style={{ flex: 1 }}>
            מצב בדיקות: כל אחד יכול לבחור כל שם. לפני השימוש האמיתי תהיה התחברות
            מאובטחת.
          </T>
        </Row>
      </Card>
      {!roster && !error && <ActivityIndicator color={theme.accent} />}
      {!!error && (
        <Card style={{ borderColor: theme.danger }}>
          <T style={{ color: theme.danger }}>{error}</T>
          <Button title="נסה שוב" onPress={load} />
        </Card>
      )}
      {roster?.map((e) => (
        <Button
          key={e.id}
          title={`${e.name}${e.role === "manager" ? " · מנהל סידור עבודה" : ""}`}
          selected={team?.me === e.id}
          disabled={!!busy}
          onPress={async () => {
            setBusy(e.id);
            setError("");
            try {
              await linkEmployee(e.id);
              router.replace("/");
            } catch (err) {
              setError(err.message);
            } finally {
              setBusy("");
            }
          }}
        />
      ))}
      {!!busy && (
        <View style={{ alignItems: "center" }}>
          <ActivityIndicator color={theme.accent} />
        </View>
      )}
    </Screen>
  );
}
