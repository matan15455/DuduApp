// Manager: change one position (absence, backup, hours, reset), into the
// shared draft or published immediately for urgent cases.
import React, { useState } from "react";
import { Alert, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { DOW, META, parse, shortDate } from "../lib/schedule";
import {
  backupCandidates,
  employeeName,
  positionKey,
  positions,
  workWarnings,
} from "../lib/team";
import {
  applyOps,
  assignOp,
  describeOp,
  hoursOp,
  REASONS,
  resetOp,
} from "../lib/ops";
import { Button, Card, PickerField, Row, s, Screen, T } from "../components/ui";

const KIND = {
  free: ["פנוי", "check-circle"],
  double: ["כפולה", "layers"],
  shortRest: ["מנוחה קצרה", "alert-circle"],
  unavailable: ["לא זמין", "x-circle"],
};

export default function Position() {
  const params = useLocalSearchParams();
  const { team, draft, theme, addDraft, removeDraft, publish, notify } =
    useApp();
  const [mode, setMode] = useState("menu"); // menu | absent | hours
  const [reason, setReason] = useState("vacation");
  const [pending, setPending] = useState(null); // op awaiting confirmation
  const [busy, setBusy] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  if (!team?.manager) return null;

  const day = String(params.day),
    slot = String(params.slot),
    owner = String(params.owner);
  const key = positionKey(day, slot, owner);
  const draftOps = (draft?.ops || []).map((d) => d.op);
  // What the manager is planning on top of: official + draft.
  const planned = applyOps(team, draftOps);
  const official = positions(team, day).find((p) => p.key === key);
  const position = positions(planned, day).find((p) => p.key === key);
  const inDraft = draft?.ops.find(
    (d) => d.op.date === day && d.op.slot === slot && d.op.owner === owner,
  );
  if (!position || !official)
    return (
      <Screen title="המשמרת לא נמצאה">
        <T>ייתכן שהסבב השתנה. חזור ללוח הצוות.</T>
        <Button title="חזור" onPress={() => router.back()} />
      </Screen>
    );
  const name = (id) => employeeName(team, id);
  const title = `${META[slot].label} · ${DOW[parse(day).getDay()]} ${shortDate(day)}`;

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

  // The chosen change, previewed with safety warnings for whoever fills it.
  if (pending) {
    const after = applyOps(planned, [pending]);
    const who = pending.filledBy;
    const warnings =
      who && who !== owner ? workWarnings(after, who, day, day) : [];
    const d = describeOp(team, pending);
    return (
      <Screen title="אישור שינוי" subtitle={title}>
        <Card>
          <T size={18} weight="bold">
            {d.text}
          </T>
          {warnings.map((w) => (
            <Row key={w.kind + w.day}>
              <Feather name="alert-triangle" size={16} color={theme.danger} />
              <T style={{ color: theme.danger, flex: 1 }}>
                {w.kind === "continuous"
                  ? `${name(who)} יעבוד ${Math.round(w.hours)} שעות ברצף`
                  : `${name(who)} ינוח רק ${Math.round(w.hours)} שעות בין משמרות`}
              </T>
            </Row>
          ))}
        </Card>
        <Button
          title="הוסף לטיוטה"
          primary
          disabled={busy}
          onPress={() => run(() => addDraft([pending]), "נוסף לטיוטה")}
        />
        <Button
          title="פרסם עכשיו (דחוף)"
          disabled={busy}
          onPress={() =>
            Alert.alert(
              "לפרסם מיד?",
              "השינוי ייכנס לסידור הרשמי של כולם עכשיו, בלי לחכות לשאר הטיוטה.",
              [
                { text: "ביטול", style: "cancel" },
                {
                  text: "פרסם",
                  onPress: () =>
                    run(() => publish([pending], d.text), "השינוי פורסם"),
                },
              ],
            )
          }
        />
        <Button title="חזור" onPress={() => setPending(null)} />
      </Screen>
    );
  }

  if (mode === "absent") {
    // Rank backups as if the position were already empty.
    const empty = { ...position, filledBy: null };
    const candidates = backupCandidates(
      applyOps(planned, [assignOp(position, null, reason)]),
      empty,
    );
    return (
      <Screen title={`${name(owner)} נעדר`} subtitle={title}>
        <T weight="bold">סיבה</T>
        <View style={s.wrap}>
          {["vacation", "sick", "reserve", "other"].map((r) => (
            <Button
              key={r}
              title={REASONS[r]}
              selected={reason === r}
              onPress={() => setReason(r)}
            />
          ))}
        </View>
        {official.needsCover ? (
          <>
            <T weight="bold">מי מגבה?</T>
            {candidates.map((c) => (
              <Button
                key={c.employee.id}
                title={`${c.employee.name} · ${KIND[c.kind][0]}${c.recentBackups ? ` · ${c.recentBackups} גיבויים לאחרונה` : ""}`}
                icon={KIND[c.kind][1]}
                disabled={c.kind === "unavailable"}
                onPress={() =>
                  setPending(assignOp(position, c.employee.id, reason))
                }
              />
            ))}
            <Button
              title="השאר חסר בינתיים"
              onPress={() => setPending(assignOp(position, null, reason))}
            />
          </>
        ) : (
          <Button
            title="סמן כנעדר (לא נדרש מגבה)"
            primary
            onPress={() => setPending(assignOp(position, null, reason))}
          />
        )}
        <Button title="חזור" onPress={() => setMode("menu")} />
      </Screen>
    );
  }

  if (mode === "hours")
    return (
      <Screen title="שעות ליום הזה" subtitle={title}>
        <Card>
          <PickerField
            mode="time"
            label="התחלה"
            value={start}
            onChange={setStart}
          />
          <PickerField mode="time" label="סיום" value={end} onChange={setEnd} />
        </Card>
        {end <= start && (
          <T muted size={14}>
            המשמרת מסתיימת ביום הבא.
          </T>
        )}
        <Button
          title="המשך"
          primary
          disabled={start === end}
          onPress={() => setPending(hoursOp(position, start, end))}
        />
        <Button title="חזור" onPress={() => setMode("menu")} />
      </Screen>
    );

  const changed = official.status !== "regular" || official.customHours;
  return (
    <Screen title={title} subtitle={`העמדה של ${name(owner)}`}>
      <Card>
        <T size={13} muted weight="bold">
          בסידור הרשמי
        </T>
        <T size={18} weight="bold">
          {official.status === "regular"
            ? `${name(owner)} · ${official.start}–${official.end}`
            : official.status === "covered"
              ? `${name(official.filledBy)} מגבה את ${name(owner)}`
              : official.status === "vacant"
                ? `חסר · ${name(owner)} נעדר`
                : `${name(owner)} לא בעבודה`}
        </T>
      </Card>
      {inDraft && (
        <Card style={{ borderColor: theme.accent }}>
          <T size={13} muted weight="bold">
            ממתין בטיוטה{inDraft.stale ? " · הסידור השתנה מאז, בדוק שוב" : ""}
          </T>
          <T weight="bold">{describeOp(team, inDraft.op).text}</T>
          <Button
            title="הסר מהטיוטה"
            disabled={busy}
            onPress={() => run(() => removeDraft([inDraft.id]), "הוסר מהטיוטה")}
          />
        </Card>
      )}
      <Button
        title={
          position.status === "vacant"
            ? "שבץ מגבה"
            : `${name(owner)} נעדר / שבץ מגבה`
        }
        icon="user-x"
        onPress={() => {
          if (position.reason && position.reason !== "away")
            setReason(position.reason);
          setMode("absent");
        }}
      />
      {position.filledBy && (
        <Button
          title="שנה שעות ליום הזה"
          icon="clock"
          onPress={() => {
            setStart(position.start);
            setEnd(position.end);
            setMode("hours");
          }}
        />
      )}
      {changed && (
        <Button
          title="החזר לסידור הרגיל"
          icon="rotate-ccw"
          onPress={() => setPending(resetOp(position))}
        />
      )}
      <Button
        title="היסטוריה של המשמרת"
        icon="clock"
        onPress={() => router.push({ pathname: "/history", params: { key } })}
      />
      <Button title="סגור" onPress={() => router.back()} />
    </Screen>
  );
}
