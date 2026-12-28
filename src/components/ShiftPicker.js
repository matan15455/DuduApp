// Manager: a small panel under the board to set one employee's day. Each tap
// goes straight into the shared draft, so the board shows it right away.
import React, { useState } from "react";
import { Alert, Pressable, ScrollView, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { DOW, META, parse, shortDate, TYPES } from "../lib/schedule";
import { employeeDay, employeeName, manualDay } from "../lib/team";
import { applyOps, clearDayOp, dayOp } from "../lib/ops";
import { Button, PickerField, Row, s, T } from "./ui";
import { NameChip } from "./bits";

const SHORT = {
  morning: "בוקר",
  afternoon: "צהריים",
  night: "לילה",
  off: "חופש",
  morningAfternoon: "בוקר+צהריים",
  afternoonNight: "צהריים+לילה",
  special: "שעות אחרות",
};

export default function ShiftPicker({ id, day, onClose }) {
  const { team, draft, theme, addDraft, removeDraft } = useApp();
  const [custom, setCustom] = useState(false);
  const [absent, setAbsent] = useState(false); // choosing who works instead
  const [start, setStart] = useState(team?.hours.special?.[0] || "11:00");
  const [end, setEnd] = useState(team?.hours.special?.[1] || "19:00");
  const busy = false;
  if (!team) return null;
  const items = draft?.ops || [];
  const planned = applyOps(
    team,
    items.map((d) => d.op),
  );
  const now = employeeDay(planned, id, day);
  const official = employeeDay(team, id, day);
  // The draft item already holding this employee's day, if any.
  const pending = items.find(
    (d) =>
      d.op.employeeId === id &&
      d.op.date === day &&
      d.op.kind?.startsWith("day."),
  );

  // Edits show on the board at once; saving runs in the background.
  const save = (write) => write.catch((e) => Alert.alert("לא נשמר", e.message));

  function choose(type, from = "", to = "") {
    // Back to exactly what is published: drop the draft item instead.
    const same =
      type === official.type &&
      (type !== "special" || (from === official.start && to === official.end));
    if (same && pending) save(removeDraft([pending.id]));
    else if (!same) save(addDraft([dayOp(id, day, type, from, to)]));
    setCustom(false);
  }
  /**
   * Absent: this employee is away, and the chosen backup simply works their
   * shift that day instead of whatever the backup had. Nothing is combined.
   */
  function markAbsent(backup) {
    const missed = now.type;
    const type = missed;
    const ops = [dayOp(id, day, "absent")];
    if (missed !== "off" && missed !== "absent")
      ops.push(
        dayOp(
          backup,
          day,
          type,
          type === "special" ? now.start : "",
          type === "special" ? now.end : "",
          id,
        ),
      );
    save(addDraft(ops));
    setAbsent(false);
  }
  function backToRotation() {
    if (manualDay(team, id, day)) save(addDraft([clearDayOp(id, day)]));
    else if (pending) save(removeDraft([pending.id]));
  }
  const manual = !!manualDay(planned, id, day);

  return (
    <View style={{ gap: 10 }}>
      <Row>
        <T size={17} weight="heavy" style={s.grow} numberOfLines={1}>
          {employeeName(team, id)} · {DOW[parse(day).getDay()]} {shortDate(day)}
        </T>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="סגור"
          onPress={onClose}
          hitSlop={10}
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: theme.soft,
          }}
        >
          <Feather name="x" size={20} color={theme.ink} />
        </Pressable>
      </Row>
      <View style={[s.wrap, { gap: 6 }]}>
        {TYPES.map((t) => {
          const meta = META[t];
          const on =
            t === "special"
              ? custom || now.type === t
              : now.type === t && !custom;
          return (
            <Pressable
              key={t}
              accessibilityRole="button"
              accessibilityState={{ selected: on, disabled: busy }}
              accessibilityLabel={meta.label}
              disabled={busy}
              onPress={() => {
                setAbsent(false);
                if (t === "special") setCustom(true);
                else choose(t);
              }}
              style={({ pressed }) => ({
                flexDirection: "row-reverse",
                alignItems: "center",
                gap: 5,
                paddingHorizontal: 10,
                paddingVertical: 8,
                borderRadius: 14,
                backgroundColor: meta.vividBg,
                borderWidth: 3,
                borderColor: on ? meta.vividInk : meta.vividBg,
                opacity: busy ? 0.5 : pressed ? 0.7 : 1,
              })}
            >
              <Feather name={meta.icon} size={15} color={meta.vividInk} />
              <T size={14} weight="bold" style={{ color: meta.vividInk }}>
                {SHORT[t]}
              </T>
              {on && <Feather name="check" size={15} color={meta.vividInk} />}
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: absent || now.type === "absent" }}
          disabled={busy || !now.work}
          onPress={() => {
            setCustom(false);
            setAbsent(true);
          }}
          style={{
            flexDirection: "row-reverse",
            alignItems: "center",
            gap: 5,
            paddingHorizontal: 10,
            paddingVertical: 8,
            borderRadius: 14,
            backgroundColor: META.absent.vividBg,
            borderWidth: 3,
            borderColor:
              absent || now.type === "absent"
                ? META.absent.vividInk
                : META.absent.vividBg,
            opacity: busy || !now.work ? 0.45 : 1,
          }}
        >
          <Feather name="user-x" size={15} color={META.absent.vividInk} />
          <T size={14} weight="bold" style={{ color: META.absent.vividInk }}>
            נעדר
          </T>
        </Pressable>
        {(manual || pending) && (
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={backToRotation}
            style={{
              flexDirection: "row-reverse",
              alignItems: "center",
              gap: 5,
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: theme.border,
            }}
          >
            <Feather name="rotate-ccw" size={15} color={theme.ink} />
            <T size={14} weight="bold">
              לפי הסבב
            </T>
          </Pressable>
        )}
      </View>
      {absent && (
        <View style={{ gap: 6 }}>
          <T size={14} weight="bold">
            מי עובד במקומו?
          </T>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ direction: "ltr" }}
            contentContainerStyle={{ flexDirection: "row-reverse", gap: 2 }}
          >
            {team.employees
              .filter((e) => e.active !== false && e.id !== id)
              .map((e) => (
                <NameChip
                  key={e.id}
                  compact
                  team={team}
                  id={e.id}
                  name={e.name}
                  onPress={() => markAbsent(e.id)}
                />
              ))}
          </ScrollView>
          <Button title="ביטול" onPress={() => setAbsent(false)} />
        </View>
      )}
      {custom && (
        <Row>
          <PickerField
            mode="time"
            label="התחלה"
            value={start}
            onChange={setStart}
          />
          <PickerField mode="time" label="סיום" value={end} onChange={setEnd} />
          <Button
            title="החל"
            primary
            disabled={busy || start === end}
            style={{ alignSelf: "flex-end" }}
            onPress={() => choose("special", start, end)}
          />
        </Row>
      )}
    </View>
  );
}

/** Bar under the board: how many changes wait in the draft, and publish. */
export function DraftBar() {
  const { draft, publishFromDraft, removeDraft, notify } = useApp();
  const [busy, setBusy] = useState(false);
  const items = draft?.ops || [];
  if (!items.length) return null;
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
    <Row style={{ gap: 8 }}>
      <View
        style={{
          minWidth: 34,
          height: 34,
          borderRadius: 17,
          paddingHorizontal: 8,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: META.morning.vividBg,
        }}
      >
        <T weight="heavy" style={{ color: META.morning.vividInk }}>
          {items.length}
        </T>
      </View>
      <T weight="bold" style={s.grow} numberOfLines={1}>
        {items.length === 1
          ? "שינוי אחד ממתין"
          : `${items.length} שינויים ממתינים`}
      </T>
      <Button
        title="בטל"
        disabled={busy}
        onPress={() =>
          Alert.alert("לבטל את כל השינויים?", "הלוח יחזור לסידור המפורסם.", [
            { text: "לא", style: "cancel" },
            {
              text: "בטל הכל",
              style: "destructive",
              onPress: () =>
                run(
                  () => removeDraft(items.map((d) => d.id)),
                  "השינויים בוטלו",
                ),
            },
          ])
        }
      />
      <Button
        title="פרסם"
        icon="send"
        primary
        disabled={busy}
        onPress={() =>
          run(() => publishFromDraft(null, "עדכון סידור"), "פורסם לכל הצוות")
        }
      />
    </Row>
  );
}
