// New request: an absence (asking people to back up each shift), or a swap /
// handover — including taking a colleague's shift on your day off.
import React, { useMemo, useState } from "react";
import { Alert, ScrollView, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useApp } from "../state/AppProvider";
import { addDays } from "../lib/schedule";
import { employeeName } from "../lib/team";
import { absenceItems, ownItem } from "../lib/requests";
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
import { NameChip, ShiftChip } from "../components/bits";

/** Everyone else as compact name chips in one scrolling row. */
function People({ team, selected, onToggle, exclude }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 2, flexDirection: "row-reverse" }}
      style={{ direction: "ltr" }}
    >
      {team.employees
        .filter((e) => e.active !== false && !exclude.includes(e.id))
        .map((e) => (
          <NameChip
            key={e.id}
            compact
            team={team}
            id={e.id}
            name={e.name}
            selected={selected.includes(e.id)}
            onPress={() => onToggle(e.id)}
          />
        ))}
    </ScrollView>
  );
}

/** Someone's shift on a day, or that they are off. */
function DayShift({ item, offText }) {
  if (item) return <ShiftChip date={item.date} slot={item.slot} />;
  return (
    <Card style={{ paddingVertical: 12 }}>
      <T muted>{offText}</T>
    </Card>
  );
}

const keyOf = (i) => `${i.date}|${i.slot}|${i.owner}`;

export default function RequestNew() {
  const params = useLocalSearchParams();
  const kind = String(params.kind) === "swap" ? "swap" : "absence";
  const { team, today, theme, requestAction, notify } = useApp();
  // Opened from a day in the calendar: start on that day.
  const first =
    typeof params.date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(params.date) &&
    params.date >= today
      ? params.date
      : addDays(today, 1);
  const [from, setFrom] = useState(first);
  const [to, setTo] = useState(first);
  const [backups, setBackups] = useState({}); // item key → [employee ids]
  const [partner, setPartner] = useState("");
  const [myDay, setMyDay] = useState(first);
  const [takeNothing, setTakeNothing] = useState(false);
  const [theirDay, setTheirDay] = useState(first);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const items = useMemo(
    () =>
      team && kind === "absence" && to >= from
        ? absenceItems(team, team.me, from, to)
        : [],
    [team, kind, from, to],
  );
  if (!team) return null;
  const me = team.me;
  const name = (id) => employeeName(team, id);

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

  const noteField = (
    <TextInput
      accessibilityLabel="הערה"
      value={note}
      onChangeText={setNote}
      maxLength={300}
      placeholder="הערה (רשות)"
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
  );
  const close = <Button title="ביטול" onPress={() => router.back()} />;

  if (kind === "swap") {
    const mine = ownItem(team, me, myDay);
    const theirs =
      partner && !takeNothing ? ownItem(team, partner, theirDay) : null;
    // Give mine and take theirs, give mine only, or (on my day off) take theirs.
    const chosen = [mine, theirs].filter(Boolean);
    const ready =
      partner &&
      chosen.length > 0 &&
      (mine || theirs) &&
      !(takeNothing && !mine);
    const giveaway = takeNothing && !!mine;
    return (
      <Screen
        title="החלפת משמרת"
        action={close}
        keyboardAware
        footer={
          <Button
            title={partner ? `שלח ל${name(partner)}` : "בחר עם מי"}
            icon="send"
            primary
            disabled={busy || !ready}
            onPress={() => {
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
        }
      >
        <Section>1 · עם מי?</Section>
        <People
          team={team}
          selected={partner ? [partner] : []}
          onToggle={(id) => setPartner((p) => (p === id ? "" : id))}
          exclude={[me]}
        />

        <Section>2 · היום שלך</Section>
        <PickerField
          label="ביום"
          value={myDay}
          onChange={(d) => {
            setMyDay(d);
            setTheirDay(d);
          }}
        />
        <DayShift
          item={mine}
          offText="אתה בחופש ביום הזה. אפשר לקחת משמרת שלו."
        />

        {!!partner && (
          <>
            <Section>3 · מה אתה לוקח ממנו?</Section>
            <Row>
              <Button
                title="משמרת שלו"
                selected={!takeNothing}
                style={s.grow}
                onPress={() => setTakeNothing(false)}
              />
              <Button
                title="כלום, רק למסור"
                selected={takeNothing}
                disabled={!mine}
                style={s.grow}
                onPress={() => setTakeNothing(true)}
              />
            </Row>
            {!takeNothing && (
              <>
                <PickerField
                  label="ביום"
                  value={theirDay}
                  onChange={setTheirDay}
                />
                <DayShift
                  item={theirs}
                  offText={`${name(partner)} לא עובד ביום הזה. בחר יום אחר.`}
                />
              </>
            )}
          </>
        )}
        {noteField}
      </Screen>
    );
  }

  // Absence: each shift that needs cover can ask whoever the employee wants.
  const toggle = (item, id) =>
    setBackups((b) => {
      const list = b[keyOf(item)] || [];
      return {
        ...b,
        [keyOf(item)]: list.includes(id)
          ? list.filter((x) => x !== id)
          : [...list, id],
      };
    });
  return (
    <Screen
      title="בקשת היעדרות"
      action={close}
      keyboardAware
      footer={
        <View style={{ gap: 8 }}>
          <Button
            title="שלח"
            icon="send"
            primary
            disabled={busy || !items.length || to < from}
            onPress={() =>
              send(
                {
                  kind: "absence",
                  reason: "vacation",
                  from,
                  to,
                  note,
                  items: items.map(({ date, slot, owner, needsCover }) => ({
                    date,
                    slot,
                    owner,
                    needsCover,
                    ...(needsCover
                      ? { backups: backups[keyOf({ date, slot, owner })] || [] }
                      : {}),
                  })),
                },
                "הבקשה נשלחה",
              )
            }
          />
        </View>
      }
    >
      <Row>
        <PickerField
          label="מתאריך"
          value={from}
          onChange={(d) => {
            setFrom(d);
            if (to < d) setTo(d);
          }}
        />
        <PickerField label="עד תאריך" value={to} onChange={setTo} />
      </Row>
      {!items.length && <T muted>אין לך משמרות בתאריכים האלה.</T>}
      {items.map((i) => (
        <Card key={keyOf(i)} style={{ gap: 8, padding: 12 }}>
          <ShiftChip date={i.date} slot={i.slot} />
          {i.needsCover && (
            <>
              <T size={13} weight="bold" muted>
                למי לשלוח בקשת גיבוי? (אפשר כמה)
              </T>
              <People
                team={team}
                selected={backups[keyOf(i)] || []}
                onToggle={(id) => toggle(i, id)}
                exclude={[me, i.owner]}
              />
            </>
          )}
        </Card>
      ))}
      {noteField}
    </Screen>
  );
}
