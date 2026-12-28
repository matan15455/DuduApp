// Manager: set one employee's day by hand. It becomes exactly that — nobody is
// assumed to cover, nothing else changes.
import React, { useState } from "react";
import { Alert } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useApp } from "../state/AppProvider";
import { DOW, META, parse, shortDate, TYPES } from "../lib/schedule";
import { employeeDay, employeeName, manualDay, typeHours } from "../lib/team";
import { applyOps, clearDayOp, dayOp } from "../lib/ops";
import { Button, Card, PickerField, Screen, Section } from "../components/ui";

export default function EmployeeDay() {
  const params = useLocalSearchParams();
  const { team, draft, today, addDraft, publish, notify } = useApp();
  const id = String(params.id || "");
  const day =
    typeof params.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.day)
      ? params.day
      : today;
  const planned = team
    ? applyOps(
        team,
        (draft?.ops || []).map((d) => d.op),
      )
    : null;
  const current = planned ? employeeDay(planned, id, day) : null;
  const [type, setType] = useState(current?.type || null);
  const [start, setStart] = useState(
    current?.type === "special"
      ? current.start
      : team?.hours.special?.[0] || "11:00",
  );
  const [end, setEnd] = useState(
    current?.type === "special"
      ? current.end
      : team?.hours.special?.[1] || "19:00",
  );
  const [busy, setBusy] = useState(false);
  if (!team?.manager || !current) return null;
  const name = employeeName(team, id);
  const when = `${DOW[parse(day).getDay()]} ${shortDate(day)}`;
  const manual = !!manualDay(planned, id, day);
  const unchanged =
    manual &&
    type === current.type &&
    (type !== "special" || (start === current.start && end === current.end));
  const hoursOf = (t) =>
    t === "off"
      ? ""
      : t === "special"
        ? `${start}–${end}`
        : typeHours(team, t).join("–");

  async function save(ops, toDraft) {
    setBusy(true);
    try {
      if (toDraft) await addDraft(ops);
      else await publish(ops, `${name} ${when}`);
      notify(toDraft ? "נוסף לטיוטה" : "עודכן");
      router.back();
    } catch (e) {
      Alert.alert("הפעולה לא בוצעה", e.message);
    } finally {
      setBusy(false);
    }
  }
  const op = type ? dayOp(id, day, type, start, end) : null;
  const disabled =
    busy || !op || unchanged || (type === "special" && start === end);

  return (
    <Screen
      title={name}
      subtitle={when}
      action={<Button title="ביטול" onPress={() => router.back()} />}
      footer={
        <>
          <Button
            title="שמור ופרסם"
            icon="check"
            primary
            disabled={disabled}
            onPress={() => save([op], false)}
          />
          <Button
            title="לטיוטה"
            disabled={disabled}
            style={{ marginTop: 8 }}
            onPress={() => save([op], true)}
          />
        </>
      }
    >
      <Section>מה {name} עובד?</Section>
      {TYPES.map((t) => (
        <Card key={t} style={{ padding: 0 }}>
          <Button
            shiftType={t}
            icon={META[t].icon}
            title={`${META[t].label}${hoursOf(t) ? ` · ${hoursOf(t)}` : ""}`}
            selected={type === t}
            onPress={() => setType(t)}
          />
        </Card>
      ))}
      {type === "special" && (
        <Card>
          <PickerField
            mode="time"
            label="התחלה"
            value={start}
            onChange={setStart}
          />
          <PickerField mode="time" label="סיום" value={end} onChange={setEnd} />
        </Card>
      )}
      {manual && (
        <Button
          title="חזרה לסבב"
          icon="rotate-ccw"
          disabled={busy}
          onPress={() => save([clearDayOp(id, day)], false)}
        />
      )}
    </Screen>
  );
}
