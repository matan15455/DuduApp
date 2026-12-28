// New request: a vacation, or a shift swap / handover.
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

/** Everyone else, as a row of colored name chips to pick from. */
function People({ team, selected, onSelect, exclude }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 4, flexDirection: "row-reverse" }}
      style={{ direction: "ltr" }}
    >
      {team.employees
        .filter((e) => e.active !== false && !exclude.includes(e.id))
        .map((e) => (
          <NameChip
            key={e.id}
            team={team}
            id={e.id}
            name={e.name}
            selected={selected === e.id}
            onPress={() => onSelect(selected === e.id ? "" : e.id)}
          />
        ))}
    </ScrollView>
  );
}

/** The employee's shift on a picked day, or a note that they do not work. */
function DayShift({ item, who }) {
  if (item) return <ShiftChip date={item.date} slot={item.slot} />;
  return (
    <Card style={{ paddingVertical: 12 }}>
      <T muted>{who} לא עובד ביום הזה. בחר יום אחר.</T>
    </Card>
  );
}

export default function RequestNew() {
  const params = useLocalSearchParams();
  const kind = String(params.kind) === "swap" ? "swap" : "absence";
  const { team, today, theme, requestAction, notify } = useApp();
  // Opened from a day in the calendar: start on that day.
  const tomorrow =
    typeof params.date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(params.date) &&
    params.date >= today
      ? params.date
      : addDays(today, 1);
  const [from, setFrom] = useState(tomorrow);
  const [to, setTo] = useState(tomorrow);
  const [backup, setBackup] = useState("");
  const [partner, setPartner] = useState("");
  const [myDay, setMyDay] = useState(tomorrow);
  const [giveaway, setGiveaway] = useState(false);
  const [theirDay, setTheirDay] = useState(tomorrow);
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
      partner && !giveaway ? ownItem(team, partner, theirDay) : null;
    const ready = partner && mine && (giveaway || theirs);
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
              const chosen = giveaway ? [mine] : [mine, theirs];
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
          selected={partner}
          onSelect={setPartner}
          exclude={[me]}
        />

        <Section>2 · איזו משמרת שלך?</Section>
        <PickerField label="ביום" value={myDay} onChange={setMyDay} />
        <DayShift item={mine} who="אתה" />

        {!!partner && (
          <>
            <Section>3 · מה אתה לוקח ממנו?</Section>
            <Row>
              <Button
                title="משמרת שלו"
                selected={!giveaway}
                style={s.grow}
                onPress={() => setGiveaway(false)}
              />
              <Button
                title="כלום, רק למסור"
                selected={giveaway}
                style={s.grow}
                onPress={() => setGiveaway(true)}
              />
            </Row>
            {!giveaway && (
              <>
                <PickerField
                  label="ביום"
                  value={theirDay}
                  onChange={setTheirDay}
                />
                <DayShift item={theirs} who={name(partner)} />
              </>
            )}
          </>
        )}
        {noteField}
      </Screen>
    );
  }

  const cover = items.filter((i) => i.needsCover);
  return (
    <Screen
      title="בקשת היעדרות"
      action={close}
      keyboardAware
      footer={
        <Button
          title="שלח לאחראים"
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
                  ...(backup && needsCover ? { backup } : {}),
                })),
              },
              "הבקשה נשלחה",
            )
          }
        />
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
      <Section>
        {items.length
          ? `המשמרות שלך (${items.length})`
          : "אין לך משמרות בתאריכים האלה"}
      </Section>
      <View style={{ gap: 8 }}>
        {items.map((i) => (
          <ShiftChip
            key={`${i.date}${i.slot}${i.owner}`}
            date={i.date}
            slot={i.slot}
          />
        ))}
      </View>
      {cover.length > 0 && (
        <>
          <Section>סיכמת עם מישהו שיגבה? (רשות)</Section>
          <People
            team={team}
            selected={backup}
            onSelect={setBackup}
            exclude={[me]}
          />
        </>
      )}
      {noteField}
    </Screen>
  );
}
