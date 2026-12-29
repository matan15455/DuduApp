// Manager: review the shared draft, see its impact, and publish it.
import React, { useState } from "react";
import { Alert, View } from "react-native";
import { router } from "expo-router";
import { useApp } from "../state/AppProvider";
import { employeeName } from "../lib/team";
import { describeOp } from "../lib/ops";
import { Button, Card, Row, s, Screen, T } from "../components/ui";

export default function Draft() {
  const { team, draft, theme, removeDraft, publishFromDraft, notify } =
    useApp();
  const [busy, setBusy] = useState(false);
  if (!team?.manager) return null;
  const items = draft?.ops || [];
  const name = (id) => employeeName(team, id);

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
          ? `${items.length} שינויים ממתינים · משותפת למנהלי הסידור`
          : "אין שינויים ממתינים"
      }
    >
      {items.map((d) => {
        const text = describeOp(team, d.op);
        return (
          <Card
            key={d.id}
            style={{
              borderColor: d.stale ? theme.danger : undefined,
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
                "הסידור הרשמי יתעדכן אצל כל הצוות.",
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
