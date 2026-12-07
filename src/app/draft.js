// Manager: review the shared draft, see its impact, and publish it.
import React, { useState } from "react";
import { Alert, View } from "react-native";
import { router } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { addDays } from "../lib/schedule";
import { employeeName, vacancies, workWarnings } from "../lib/team";
import { affectedEmployees, applyOps, describeOp } from "../lib/ops";
import { Button, Card, Row, s, Screen, Section, T } from "../components/ui";

export default function Draft() {
  const { team, draft, theme, removeDraft, publishFromDraft, notify } =
    useApp();
  const [busy, setBusy] = useState(false);
  if (!team?.manager) return null;
  const items = draft?.ops || [];
  const ops = items.map((d) => d.op);
  const after = applyOps(team, ops);
  const name = (id) => employeeName(team, id);

  // Impact over the dates the draft touches.
  const dates = ops
    .map((o) => o.date || o.from)
    .filter(Boolean)
    .sort();
  const from = dates[0],
    to = dates.length ? addDays(dates[dates.length - 1], 1) : null;
  const gaps = from ? vacancies(after, from, to) : [];
  const people = affectedEmployees(team, ops);
  const warnings = from
    ? people.flatMap((id) =>
        workWarnings(after, id, from, to).map((w) => ({ ...w, id })),
      )
    : [];
  const stale = items.filter((d) => d.stale).length;

  async function run(action, message) {
    setBusy(true);
    try {
      await action();
      notify(message);
    } catch (e) {
      Alert.alert("הפעולה לא בוצעה", e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      title="טיוטה"
      subtitle={
        items.length
          ? `${items.length} שינויים ממתינים · משותפת לשני האחראים`
          : "אין שינויים ממתינים"
      }
    >
      {items.length > 0 && (
        <Card>
          <Section>לפני פרסום</Section>
          <T>יושפעו: {people.map(name).join(", ") || "—"}</T>
          {gaps.length > 0 && (
            <Row>
              <Feather name="alert-triangle" size={16} color={theme.danger} />
              <T style={{ color: theme.danger, flex: 1 }}>
                {gaps.length} משמרות יישארו בלי מגבה
              </T>
            </Row>
          )}
          {warnings.map((w) => (
            <Row key={`${w.id}${w.day}${w.kind}`}>
              <Feather name="alert-circle" size={16} color={theme.danger} />
              <T style={{ color: theme.danger, flex: 1 }}>
                {w.kind === "continuous"
                  ? `${name(w.id)}: ${Math.round(w.hours)} שעות ברצף`
                  : `${name(w.id)}: רק ${Math.round(w.hours)} שעות מנוחה`}
              </T>
            </Row>
          ))}
          {stale > 0 && (
            <T style={{ color: theme.danger }}>
              {stale} שינויים נוגעים במשמרות שהשתנו מאז שנוספו. בדוק אותם.
            </T>
          )}
          {!gaps.length && !warnings.length && !stale && (
            <Row>
              <Feather name="check-circle" size={16} color={theme.accent} />
              <T>אין חוסרים או אזהרות</T>
            </Row>
          )}
        </Card>
      )}
      {items.map((d) => {
        const text = describeOp(team, d.op);
        return (
          <Card
            key={d.id}
            style={{
              borderColor: d.stale || text.vacancy ? theme.danger : undefined,
              gap: 6,
            }}
          >
            <T size={13} muted weight="bold">
              {text.when}
            </T>
            <T weight="bold">{text.text}</T>
            <Row>
              <T size={13} muted style={s.grow}>
                {name(d.author)}
                {d.stale ? " · הסידור השתנה מאז" : ""}
              </T>
              <Button
                title="הסר"
                disabled={busy}
                onPress={() => run(() => removeDraft([d.id]), "הוסר מהטיוטה")}
              />
            </Row>
          </Card>
        );
      })}
      <View style={{ gap: 10 }}>
        {items.length > 0 && (
          <Button
            title={`פרסם ${items.length} שינויים`}
            primary
            disabled={busy}
            onPress={() =>
              Alert.alert(
                "לפרסם את הטיוטה?",
                `הסידור הרשמי יתעדכן אצל כל הצוות.${gaps.length ? `\n${gaps.length} משמרות עדיין בלי מגבה.` : ""}`,
                [
                  { text: "ביטול", style: "cancel" },
                  {
                    text: "פרסם",
                    onPress: () =>
                      run(async () => {
                        await publishFromDraft(null, "פרסום טיוטה");
                        router.back();
                      }, "הסידור פורסם"),
                  },
                ],
              )
            }
          />
        )}
        <Button title="סגור" onPress={() => router.back()} />
      </View>
    </Screen>
  );
}
