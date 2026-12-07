// Manager: add a shift with custom hours (training, special task…) on a day.
import React, { useState } from "react";
import { Alert, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useApp } from "../state/AppProvider";
import { DOW, parse, shortDate } from "../lib/schedule";
import { describeOp } from "../lib/ops";
import {
  Button,
  Card,
  PickerField,
  s,
  Screen,
  Section,
  T,
} from "../components/ui";

export default function Extra() {
  const params = useLocalSearchParams();
  const { team, today, theme, addDraft, publish, notify } = useApp();
  const day =
    typeof params.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.day)
      ? params.day
      : today;
  const [employee, setEmployee] = useState("");
  const [start, setStart] = useState(team?.hours.special?.[0] || "11:00");
  const [end, setEnd] = useState(team?.hours.special?.[1] || "19:00");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (!team?.manager) return null;
  const op = {
    kind: "extra.add",
    date: day,
    employeeId: employee,
    start,
    end,
    note: note.trim(),
  };

  async function run(action, message) {
    setBusy(true);
    try {
      await action();
      notify(message);
      router.back();
    } catch (e) {
      Alert.alert("הפעולה לא בוצעה", e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      title="משמרת בשעות חריגות"
      subtitle={`${DOW[parse(day).getDay()]} ${shortDate(day)}`}
      action={<Button title="ביטול" onPress={() => router.back()} />}
      keyboardAware
    >
      <Section>מי?</Section>
      <View style={s.wrap}>
        {team.employees
          .filter((e) => e.active !== false)
          .map((e) => (
            <Button
              key={e.id}
              title={e.name}
              selected={employee === e.id}
              onPress={() => setEmployee(e.id)}
            />
          ))}
      </View>
      <Card>
        <PickerField
          mode="time"
          label="התחלה"
          value={start}
          onChange={setStart}
        />
        <PickerField mode="time" label="סיום" value={end} onChange={setEnd} />
      </Card>
      {end <= start && start !== end && (
        <T muted size={14}>
          המשמרת מסתיימת ביום הבא.
        </T>
      )}
      <TextInput
        accessibilityLabel="הערה למשמרת"
        value={note}
        onChangeText={setNote}
        maxLength={200}
        placeholder="למה? למשל השתלמות (רשות)"
        placeholderTextColor={theme.muted}
        style={{
          padding: 14,
          backgroundColor: theme.soft,
          borderColor: theme.border,
          borderWidth: 1,
          borderRadius: 16,
          color: theme.ink,
          fontFamily: "Assistant_400Regular",
          fontSize: 17,
          textAlign: "right",
          writingDirection: "rtl",
        }}
      />
      <Button
        title="הוסף לטיוטה"
        primary
        disabled={busy || !employee || start === end}
        onPress={() => run(() => addDraft([op]), "נוסף לטיוטה")}
      />
      <Button
        title="פרסם עכשיו"
        disabled={busy || !employee || start === end}
        onPress={() =>
          run(() => publish([op], describeOp(team, op).text), "המשמרת פורסמה")
        }
      />
    </Screen>
  );
}
