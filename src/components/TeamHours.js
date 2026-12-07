// Hours of every shift type for the team. Managers edit; others see them.
import React, { useState } from "react";
import { Alert } from "react-native";
import { useApp } from "../state/AppProvider";
import { META } from "../lib/schedule";
import { saveHours } from "../services/team";
import { Button, Card, Icon, PickerField, Row, s, T } from "./ui";

export const HOUR_TYPES = [
  "morning",
  "afternoon",
  "night",
  "morningAfternoon",
  "afternoonNight",
  "special",
];
const LABELS = {
  morningAfternoon: "בוקר + צהריים (כפולה)",
  afternoonNight: "צהריים + לילה (כפולה)",
  special: "שעות חריגות (ברירת מחדל)",
};
const FALLBACK = {
  morning: ["06:00", "14:00"],
  afternoon: ["14:00", "22:00"],
  night: ["22:00", "06:00"],
  morningAfternoon: ["06:00", "22:00"],
  afternoonNight: ["14:00", "06:00"],
  special: ["11:00", "19:00"],
};

export default function TeamHours() {
  const { team, refreshTeam, notify, theme } = useApp();
  // Only changed types are kept here; the rest always shows the server.
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState(false);
  if (!team) return null;
  const value = (type) => edits[type] || team.hours[type] || FALLBACK[type];
  const dirty = Object.keys(edits).length > 0;
  const invalid = HOUR_TYPES.some((t) => value(t)[0] === value(t)[1]);

  async function save() {
    setBusy(true);
    try {
      await saveHours(Object.fromEntries(HOUR_TYPES.map((t) => [t, value(t)])));
      await refreshTeam();
      setEdits({});
      notify("השעות נשמרו לכל הצוות");
    } catch (e) {
      Alert.alert("השעות לא נשמרו", e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {HOUR_TYPES.map((type) => {
        const [start, end] = value(type);
        return (
          <Card key={type}>
            <Row
              style={{
                backgroundColor: META[type].vividBg,
                borderRadius: 12,
                padding: 8,
              }}
            >
              <Icon type={type} />
              <T weight="bold" style={[s.grow, { color: META[type].vividInk }]}>
                {LABELS[type] || META[type].label}
              </T>
              {!team.manager && (
                <T style={[s.numbers, { color: META[type].vividInk }]}>
                  {start}–{end}
                </T>
              )}
            </Row>
            {team.manager && (
              <Row>
                {["התחלה", "סיום"].map((label, index) => (
                  <PickerField
                    key={label}
                    label={label}
                    mode="time"
                    value={index ? end : start}
                    onChange={(v) =>
                      setEdits((e) => ({
                        ...e,
                        [type]: index ? [start, v] : [v, end],
                      }))
                    }
                  />
                ))}
              </Row>
            )}
            {team.manager && start === end && (
              <T size={13} style={{ color: theme.danger }}>
                שעת ההתחלה והסיום זהות
              </T>
            )}
          </Card>
        );
      })}
      {team.manager && dirty && (
        <Row>
          <Button
            title="שמור שעות לכל הצוות"
            primary
            style={s.grow}
            disabled={busy || invalid}
            onPress={save}
          />
          <Button title="בטל" disabled={busy} onPress={() => setEdits({})} />
        </Row>
      )}
    </>
  );
}
