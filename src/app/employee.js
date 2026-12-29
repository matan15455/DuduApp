// Manager: add or edit one employee, including moving them between crews.
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Switch, TextInput } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useApp } from "../state/AppProvider";
import {
  fetchEmployeesAdmin,
  saveEmployee,
  setCrewMember,
} from "../services/team";
import { crewLabel, crewOf } from "../lib/team";
import {
  Button,
  Card,
  PickerField,
  Row,
  s,
  Screen,
  Section,
  T,
} from "../components/ui";

export default function Employee() {
  const params = useLocalSearchParams();
  const id = typeof params.id === "string" ? params.id : null;
  const { team, today, theme, notify, refreshTeam } = useApp();
  const [form, setForm] = useState(
    id ? null : { name: "", role: "worker", active: true, aliases: "" },
  );
  const current = id && team ? crewOf(team, id, today)?.id || "" : "";
  const [crew, setCrew] = useState(current);
  const [from, setFrom] = useState(today);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!id) return;
    fetchEmployeesAdmin().then(
      (all) => {
        const e = all.find((x) => x.id === id);
        if (e)
          setForm({
            name: e.name,
            role: e.role,
            active: e.active,
            aliases: e.aliases.join(", "),
          });
      },
      (e) => Alert.alert("לא ניתן לטעון", e.message),
    );
  }, [id]);
  if (!team?.manager) return null;
  if (!form)
    return (
      <Screen title="עובד">
        <ActivityIndicator />
      </Screen>
    );
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const input = {
    padding: 14,
    backgroundColor: theme.soft,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 16,
    color: theme.ink,
    fontFamily: "Assistant_400Regular",
    fontSize: 18,
    textAlign: /** @type {const} */ ("right"),
    writingDirection: /** @type {const} */ ("rtl"),
  };

  async function save() {
    setBusy(true);
    try {
      const saved = await saveEmployee({
        id,
        name: form.name,
        role: form.role,
        active: form.active,
        aliases: form.aliases
          .split(",")
          .map((a) => a.trim())
          .filter(Boolean),
      });
      if (crew !== current) await setCrewMember(saved, crew || null, from);
      await refreshTeam();
      notify(id ? "הפרטים נשמרו" : "העובד נוסף");
      router.back();
    } catch (e) {
      Alert.alert("השמירה נכשלה", e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      title={id ? form.name || "עובד" : "עובד חדש"}
      action={<Button title="ביטול" onPress={() => router.back()} />}
      keyboardAware
    >
      <Section>שם</Section>
      <TextInput
        accessibilityLabel="שם העובד"
        value={form.name}
        onChangeText={(name) => set({ name })}
        maxLength={40}
        style={input}
      />
      <Section>תפקיד</Section>
      <Row>
        <Button
          title="עובד"
          selected={form.role === "worker"}
          style={s.grow}
          onPress={() => set({ role: "worker" })}
        />
        <Button
          title="מנהל סידור עבודה"
          selected={form.role === "manager"}
          style={s.grow}
          onPress={() => set({ role: "manager" })}
        />
      </Row>
      <Card>
        <Row>
          <T weight="bold" style={s.grow}>
            פעיל
          </T>
          <Switch
            accessibilityLabel="עובד פעיל"
            value={form.active}
            onValueChange={(active) => set({ active })}
            trackColor={{ true: theme.accent }}
          />
        </Row>
        {!form.active && (
          <T size={14} muted>
            עובד לא פעיל לא יכול להתחבר ולא מוצע כמגבה.
          </T>
        )}
      </Card>
      <Section>משמרת</Section>
      <Row style={{ flexWrap: "wrap" }}>
        {team.crews.map((c) => (
          <Button
            key={c.id}
            title={crewLabel(c)}
            selected={crew === c.id}
            onPress={() => setCrew(c.id)}
          />
        ))}
        <Button
          title="ללא משמרת"
          selected={!crew}
          onPress={() => setCrew("")}
        />
      </Row>
      {crew !== current && (
        <PickerField label="החל מתאריך" value={from} onChange={setFrom} />
      )}
      <Section>השם בקובץ ה־Excel</Section>
      <TextInput
        accessibilityLabel="כינויים בקובץ האקסל, מופרדים בפסיק"
        value={form.aliases}
        onChangeText={(aliases) => set({ aliases })}
        placeholder="למשל: דודו, דודו 1"
        placeholderTextColor={theme.muted}
        style={input}
      />
      <T size={13} muted>
        כך הייבוא מזהה את השורה של העובד. אפשר כמה שמות, מופרדים בפסיק.
      </T>
      <Button
        title="שמור"
        primary
        disabled={busy || !form.name.trim()}
        onPress={save}
      />
    </Screen>
  );
}
