// Manager: import the team's Excel schedule into the shared draft.
import React, { useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, View } from "react-native";
import { router } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { DOW, META, parse, shortDate } from "../lib/schedule";
import { applyOps } from "../lib/ops";
import {
  extractTeam,
  importToOps,
  localRows,
  mergeSuggestions,
} from "../lib/teamImport";
import {
  importAvailable,
  pickWorkbook,
  suggestForEmployee,
} from "../services/scheduleImport";
import { accessToken, fetchEmployeesAdmin } from "../services/team";
import { Button, Card, Row, s, Screen, Section, T } from "../components/ui";

const CHOICES = [
  "morning",
  "afternoon",
  "night",
  "off",
  "morningAfternoon",
  "afternoonNight",
];

export default function TeamImport() {
  const { team, draft, theme, addDraft, notify } = useApp();
  const [months, setMonths] = useState(1);
  const [stage, setStage] = useState("setup"); // setup | working | review
  const [progress, setProgress] = useState("");
  const [result, setResult] = useState(null); // {fileName, people: [{employee, rows?, error?}]}
  const [choices, setChoices] = useState({}); // "id|day" → type ("" = skip)
  const [unchecked, setUnchecked] = useState(new Set());
  const [checked, setChecked] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const cancel = useRef(null);

  // Accepted rows per employee: clear ones, plus unclear ones a person decided.
  const accepted = useMemo(() => {
    if (!result) return {};
    const out = {};
    for (const p of result.people) {
      if (!p.rows) continue;
      out[p.employee.id] = p.rows
        .map((r) => {
          if (!r.needsReview) return r;
          const pick = choices[`${p.employee.id}|${r.day}`];
          return pick ? { ...r, type: pick, start: "", end: "" } : null;
        })
        .filter(Boolean);
    }
    return out;
  }, [result, choices]);
  const planned = useMemo(
    () =>
      team
        ? applyOps(
            team,
            (draft?.ops || []).map((d) => d.op),
          )
        : null,
    [team, draft],
  );
  const proposals = useMemo(
    () => (planned && result ? importToOps(planned, accepted) : []),
    [planned, result, accepted],
  );
  if (!team?.manager) return null;

  const isOn = (p) =>
    checked.has(p.key) || (p.selected && !unchecked.has(p.key));
  const toggle = (p) => {
    const on = isOn(p);
    setChecked((set) => {
      const next = new Set(set);
      if (on) next.delete(p.key);
      else next.add(p.key);
      return next;
    });
    setUnchecked((set) => {
      const next = new Set(set);
      if (on) next.add(p.key);
      else next.delete(p.key);
      return next;
    });
  };

  async function start() {
    const controller = new AbortController();
    cancel.current = controller;
    setBusy(true);
    try {
      const people = (await fetchEmployeesAdmin()).filter((e) => e.active);
      setProgress("קורא את הקובץ…");
      const picked = await pickWorkbook((bytes) =>
        extractTeam(bytes, people, new Date(), months),
      );
      if (!picked) return;
      setStage("working");
      const out = [];
      const canSuggest = importAvailable();
      const token = canSuggest ? await accessToken() : "";
      for (const item of picked.result) {
        if (item.error) {
          out.push({ employee: item.employee, error: item.error });
          continue;
        }
        let rows = localRows(item.source);
        const unclear = item.source.entries.filter(
          (e, i) => rows[i].needsReview,
        );
        if (unclear.length && canSuggest) {
          setProgress(`מזהה טקסט לא ברור אצל ${item.employee.name}…`);
          try {
            rows = mergeSuggestions(
              rows,
              await suggestForEmployee(
                item.employee.name,
                unclear,
                token,
                controller.signal,
              ),
            );
          } catch (e) {
            if (controller.signal.aborted) throw e;
            // Suggestions are optional; the manager decides anyway.
          }
        }
        out.push({ employee: item.employee, rows });
      }
      // Unclear days start as "skip": the suggestion is shown, a person picks.
      setChoices({});
      setUnchecked(new Set());
      setChecked(new Set());
      setResult({ fileName: picked.fileName, people: out });
      setStage("review");
    } catch (e) {
      if (!controller.signal.aborted) Alert.alert("הייבוא נכשל", e.message);
      setStage("setup");
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  if (stage === "setup" || stage === "working")
    return (
      <Screen
        title="ייבוא מ־Excel"
        subtitle="הסידור של כל הצוות נכנס לטיוטה, לא ישירות לסידור הרשמי."
        action={<Button title="סגור" onPress={() => router.back()} />}
      >
        <Section>טווח</Section>
        <Row>
          {[1, 2, 3].map((m) => (
            <Button
              key={m}
              title={m === 1 ? "חודש" : `${m} חודשים`}
              selected={months === m}
              style={s.grow}
              onPress={() => setMonths(m)}
            />
          ))}
        </Row>
        <T size={14} muted>
          מייבאים מהיום והלאה. כל עובד מזוהה לפי השמות שהוגדרו לו במסך העובדים.
        </T>
        {stage === "working" ? (
          <Card>
            <Row>
              <ActivityIndicator color={theme.accent} />
              <T style={s.grow}>{progress || "עובד…"}</T>
            </Row>
            <Button title="בטל" onPress={() => cancel.current?.abort()} />
          </Card>
        ) : (
          <Button
            title="בחר קובץ"
            icon="upload"
            primary
            disabled={busy}
            onPress={start}
          />
        )}
      </Screen>
    );

  const unclear = result.people.flatMap((p) =>
    (p.rows || [])
      .filter((r) => r.needsReview)
      .map((r) => ({ employee: p.employee, row: r })),
  );
  const selected = proposals.filter(isOn);
  const name = (id) => team.employees.find((e) => e.id === id)?.name || "";
  return (
    <Screen
      title="בדיקת הייבוא"
      subtitle={result.fileName}
      action={<Button title="סגור" onPress={() => router.back()} />}
    >
      {result.people
        .filter((p) => p.error)
        .map((p) => (
          <Card key={p.employee.id} style={{ borderColor: theme.danger }}>
            <T weight="bold">{p.employee.name} לא יובא</T>
            <T size={14}>{p.error}</T>
          </Card>
        ))}
      {unclear.length > 0 && (
        <>
          <Section>ימים לא ברורים ({unclear.length})</Section>
          {unclear.map(({ employee, row }) => {
            const key = `${employee.id}|${row.day}`;
            return (
              <Card key={key} style={{ gap: 8 }}>
                <Row>
                  <T weight="bold" style={s.grow}>
                    {employee.name} · {DOW[parse(row.day).getDay()]}{" "}
                    {shortDate(row.day)}
                  </T>
                  <T size={13} muted>
                    {row.sourceCell}
                  </T>
                </Row>
                <T>
                  בקובץ: “{row.change || row.base || (row.red ? "אדום" : "ריק")}
                  ”{row.type ? ` · הצעה: ${META[row.type].label}` : ""}
                </T>
                <View style={s.wrap}>
                  {CHOICES.map((type) => (
                    <Button
                      key={type}
                      title={META[type].short.replace("\n", "")}
                      selected={choices[key] === type}
                      onPress={() => setChoices((c) => ({ ...c, [key]: type }))}
                    />
                  ))}
                  <Button
                    title="דלג"
                    selected={!choices[key]}
                    onPress={() => setChoices((c) => ({ ...c, [key]: "" }))}
                  />
                </View>
              </Card>
            );
          })}
        </>
      )}
      <Section>
        שינויים מוצעים ({selected.length} מתוך {proposals.length} נבחרו)
      </Section>
      {!proposals.length && (
        <Card>
          <Row>
            <Feather name="check-circle" size={18} color={theme.accent} />
            <T>הקובץ תואם לסידור. אין מה לעדכן.</T>
          </Row>
        </Card>
      )}
      {proposals.map((p) => (
        <Pressable
          key={p.key}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: isOn(p) }}
          onPress={() => toggle(p)}
        >
          <Card
            style={{
              gap: 4,
              borderColor: p.conflict
                ? theme.danger
                : isOn(p)
                  ? theme.accent
                  : theme.line,
            }}
          >
            <Row>
              <Feather
                name={isOn(p) ? "check-square" : "square"}
                size={20}
                color={isOn(p) ? theme.accent : theme.muted}
              />
              <T size={13} muted weight="bold" style={s.grow}>
                {p.when || shortDate(p.day)}
              </T>
            </Row>
            <T weight="bold">{p.text}</T>
            {p.conflict && (
              <T size={13} style={{ color: theme.danger }}>
                סותר שינוי שכבר נעשה באפליקציה
                {p.op.owner ? ` (${name(p.op.owner)})` : ""}. האפליקציה גוברת
                אלא אם תבחר אחרת.
              </T>
            )}
            {p.review && !p.conflict && (
              <T size={13} muted>
                דורש בדיקה לפני שמוסיפים
              </T>
            )}
          </Card>
        </Pressable>
      ))}
      <Button
        title={`הוסף ${selected.length} שינויים לטיוטה`}
        primary
        disabled={busy || !selected.length}
        onPress={async () => {
          setBusy(true);
          try {
            await addDraft(selected.map((p) => p.op));
            notify("השינויים נוספו לטיוטה");
            router.replace("/draft");
          } catch (e) {
            Alert.alert("לא נוסף לטיוטה", e.message);
          } finally {
            setBusy(false);
          }
        }}
      />
      <Button title="ייבוא קובץ אחר" onPress={() => setStage("setup")} />
    </Screen>
  );
}
