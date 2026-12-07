// New request: planned absence, swap / giveaway, or a sudden absence report.
import React, { useMemo, useState } from "react";
import { Alert, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { addDays, DOW, META, parse, shortDate } from "../lib/schedule";
import { backupCandidates, employeeName, positions } from "../lib/team";
import {
  ABSENCE_REASONS,
  absenceItems,
  ownItem,
  REPORT_REASONS,
} from "../lib/requests";
import { submitRequest } from "../services/team";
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

const line = (item) =>
  `${DOW[parse(item.date).getDay()]} ${shortDate(item.date)} · ${META[item.slot].label}`;
const itemKey = (i) => `${i.date}|${i.slot}|${i.owner}`;

/** Upcoming own shifts, for choosing what to swap. */
function upcoming(team, id, today, days = 45) {
  const out = [];
  for (let n = 0; n < days; n++) {
    const item = ownItem(team, id, addDays(today, n));
    if (item) out.push(item);
  }
  return out;
}

export default function RequestNew() {
  const params = useLocalSearchParams();
  const kind = ["absence", "swap", "report"].includes(String(params.kind))
    ? String(params.kind)
    : "absence";
  const { team, today, theme, requestAction, notify } = useApp();
  const [reason, setReason] = useState(kind === "report" ? "sick" : "vacation");
  const [from, setFrom] = useState(
    kind === "report" ? today : addDays(today, 1),
  );
  const [to, setTo] = useState(kind === "report" ? today : addDays(today, 1));
  const [backups, setBackups] = useState({}); // itemKey → employee id
  const [partner, setPartner] = useState("");
  const [mineShift, setMineShift] = useState(null);
  const [theirShift, setTheirShift] = useState(null); // null + giveaway = none
  const [giveaway, setGiveaway] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const items = useMemo(
    () =>
      team && kind !== "swap" && to >= from
        ? absenceItems(team, team.me, from, to)
        : [],
    [team, kind, from, to],
  );
  if (!team) return null;
  const me = team.me;
  const name = (id) => employeeName(team, id);
  const others = team.employees.filter(
    (e) => e.id !== me && e.active !== false,
  );

  async function send(payload, message) {
    setBusy(true);
    try {
      const id = await requestAction(() => submitRequest(payload));
      notify(message);
      router.replace({ pathname: "/request", params: { id } });
    } catch (e) {
      Alert.alert("הבקשה לא נשלחה", e.message);
    } finally {
      setBusy(false);
    }
  }

  // Top candidates for one shift, as if it were already empty.
  const suggestions = (item) => {
    const p = positions(team, item.date).find(
      (x) => x.slot === item.slot && x.owner === item.owner,
    );
    return p
      ? backupCandidates(team, { ...p, filledBy: null })
          .filter((c) => c.kind !== "unavailable" && c.employee.id !== me)
          .slice(0, 3)
      : [];
  };

  const noteField = (
    <TextInput
      accessibilityLabel="הערה לאחראים"
      value={note}
      onChangeText={setNote}
      maxLength={300}
      placeholder="הערה (רשות)"
      placeholderTextColor={theme.muted}
      multiline
      style={{
        minHeight: 60,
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
  );
  const header = (title) => ({
    title,
    action: <Button title="ביטול" onPress={() => router.back()} />,
    keyboardAware: true,
  });

  if (kind === "swap") {
    const myShifts = upcoming(team, me, addDays(today, 1));
    const theirShifts = partner
      ? upcoming(team, partner, addDays(today, 1))
      : [];
    const ready = partner && mineShift && (giveaway || theirShift);
    return (
      <Screen {...header("החלפת משמרת")}>
        <Section>עם מי?</Section>
        <View style={s.wrap}>
          {others.map((e) => (
            <Button
              key={e.id}
              title={e.name}
              selected={partner === e.id}
              onPress={() => {
                setPartner(e.id);
                setTheirShift(null);
              }}
            />
          ))}
        </View>
        <Section>המשמרת שלך שתעבור אליו</Section>
        <View style={s.wrap}>
          {myShifts.slice(0, 16).map((i) => (
            <Button
              key={itemKey(i)}
              title={line(i)}
              selected={mineShift && itemKey(mineShift) === itemKey(i)}
              onPress={() => setMineShift(i)}
            />
          ))}
        </View>
        {partner && (
          <>
            <Section>מה תיקח בתמורה?</Section>
            <Button
              title="כלום, רק למסור את המשמרת"
              selected={giveaway}
              onPress={() => {
                setGiveaway(true);
                setTheirShift(null);
              }}
            />
            <View style={s.wrap}>
              {theirShifts.slice(0, 16).map((i) => (
                <Button
                  key={itemKey(i)}
                  title={line(i)}
                  selected={theirShift && itemKey(theirShift) === itemKey(i)}
                  onPress={() => {
                    setGiveaway(false);
                    setTheirShift(i);
                  }}
                />
              ))}
            </View>
          </>
        )}
        {noteField}
        <Button
          title={`שלח ל${partner ? name(partner) : "..."}`}
          primary
          disabled={busy || !ready}
          onPress={() => {
            const chosen = giveaway ? [mineShift] : [mineShift, theirShift];
            const dates = chosen.map((i) => i.date).sort();
            send(
              {
                kind: giveaway ? "giveaway" : "swap",
                from: dates[0],
                to: dates[dates.length - 1],
                items: chosen,
                partner,
                note,
              },
              `נשלח ל${name(partner)}`,
            );
          }}
        />
        <T size={13} muted>
          אחרי ש{partner ? name(partner) : "העובד"} יסכים, הבקשה עוברת לאישור
          אחראי.
        </T>
      </Screen>
    );
  }

  const report = kind === "report";
  const reasons = report ? REPORT_REASONS : ABSENCE_REASONS;
  const needCover = items.filter((i) => i.needsCover);
  return (
    <Screen {...header(report ? "דיווח היעדרות" : "בקשת חופשה")}>
      {report && (
        <Card style={{ borderColor: theme.danger }}>
          <T>
            הדיווח נכנס לסידור מיד, והאחראים מקבלים התראה דחופה כדי למצוא מגבה.
          </T>
        </Card>
      )}
      <View style={s.wrap}>
        {Object.entries(reasons).map(([key, label]) => (
          <Button
            key={key}
            title={label}
            selected={reason === key}
            onPress={() => setReason(key)}
          />
        ))}
      </View>
      <Row>
        {!report && (
          <PickerField
            label="מתאריך"
            value={from}
            onChange={(d) => {
              setFrom(d);
              if (to < d) setTo(d);
            }}
          />
        )}
        <PickerField
          label={report ? "עד תאריך" : "עד תאריך"}
          value={to}
          onChange={setTo}
        />
      </Row>
      {to < from && (
        <T style={{ color: theme.danger }}>תאריך הסיום לפני ההתחלה.</T>
      )}
      <Section>
        {items.length
          ? `${items.length} משמרות${needCover.length ? ` · ${needCover.length} צריכות מגבה` : ""}`
          : "אין משמרות בתאריכים האלה"}
      </Section>
      {items.map((item) => {
        const key = itemKey(item);
        const picks = !report && item.needsCover ? suggestions(item) : [];
        return (
          <Card key={key} style={{ gap: 8 }}>
            <Row>
              <Feather
                name={META[item.slot].icon}
                size={16}
                color={theme.accent}
              />
              <T weight="bold" style={s.grow}>
                {line(item)}
              </T>
              {item.covering && (
                <T size={13} muted>
                  גיבוי ל{name(item.owner)}
                </T>
              )}
              {!item.needsCover && (
                <T size={13} muted>
                  לא נדרש מגבה
                </T>
              )}
            </Row>
            {picks.length > 0 && (
              <>
                <T size={13} muted>
                  סיכמת עם מישהו שיגבה? (רשות)
                </T>
                <View style={s.wrap}>
                  {picks.map((c) => (
                    <Button
                      key={c.employee.id}
                      title={`${c.employee.name}${c.kind === "double" ? " · כפולה" : ""}`}
                      selected={backups[key] === c.employee.id}
                      onPress={() =>
                        setBackups((b) => ({
                          ...b,
                          [key]:
                            b[key] === c.employee.id
                              ? undefined
                              : c.employee.id,
                        }))
                      }
                    />
                  ))}
                </View>
              </>
            )}
          </Card>
        );
      })}
      {!report && noteField}
      <Button
        title={report ? "דווח עכשיו" : "שלח לאחראים"}
        primary
        disabled={busy || !items.length || to < from}
        onPress={() => {
          const payload = {
            kind: report ? "report" : "absence",
            reason,
            from,
            to,
            note,
            items: items.map(({ date, slot, owner, needsCover }) => ({
              date,
              slot,
              owner,
              needsCover,
              ...(backups[itemKey({ date, slot, owner })]
                ? { backup: backups[itemKey({ date, slot, owner })] }
                : {}),
            })),
          };
          if (!report) return send(payload, "הבקשה נשלחה לאחראים");
          Alert.alert(
            "לדווח עכשיו?",
            `${items.length} משמרות יסומנו כהיעדרות והאחראים יקבלו התראה.`,
            [
              { text: "ביטול", style: "cancel" },
              {
                text: "דווח",
                style: "destructive",
                onPress: () =>
                  send(
                    payload,
                    reason === "sick"
                      ? "הדיווח נשלח. החלמה מהירה"
                      : "הדיווח נשלח",
                  ),
              },
            ],
          );
        }}
      />
      {!report && needCover.length > 0 && (
        <T size={13} muted>
          לפני אישור כל משמרת צריכה מגבה שהסכים. מגבה שתבחר כאן יקבל בקשה לאשר;
          את השאר ישלימו האחראים.
        </T>
      )}
    </Screen>
  );
}
