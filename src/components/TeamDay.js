import React from "react";
import { Alert, Pressable, View } from "react-native";
import { router } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { META } from "../lib/schedule";
import { dayRoster, employeeName, SLOTS } from "../lib/team";
import { Button, Card, Row, s, T } from "./ui";
import { avatarColor } from "./bits";

/** One position: who works it; a person away is shown quietly, not as missing. */
export function PositionLine({ team, position, me }) {
  const { theme } = useApp();
  const name = (id) => employeeName(team, id);
  const mine = position.filledBy === me;
  const status = {
    regular: null,
    covered:
      position.reason === "swap"
        ? `במקום ${name(position.owner)} (החלפה)`
        : `מגבה את ${name(position.owner)}`,
    vacant: "לא עובד",
    absent: "לא עובד",
    manual: null,
  }[position.status];
  const away = position.status === "vacant" || position.status === "absent";
  const color = away ? theme.muted : theme.ink;
  const who = away ? position.owner : position.filledBy;
  const line = (
    <Row style={{ gap: 8, minHeight: team.manager ? 36 : undefined }}>
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: 13,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: away ? theme.soft : avatarColor(team, who),
        }}
      >
        <T
          size={13}
          weight="heavy"
          style={{ color: away ? theme.muted : "#FFFFFF" }}
        >
          {name(who).slice(0, 1)}
        </T>
      </View>
      <T weight="bold" style={{ color }}>
        {name(who)}
        {mine ? " (אתה)" : ""}
      </T>
      {!!status && (
        <T size={13} style={[s.grow, { color }]} numberOfLines={1}>
          {status}
        </T>
      )}
      {position.customHours && position.status !== "vacant" && (
        <T size={13} muted style={s.numbers}>
          {position.start}–{position.end}
        </T>
      )}
      {team.manager && (
        <Feather name="chevron-left" size={16} color={theme.muted} />
      )}
    </Row>
  );
  // Managers open the position editor.
  if (!team.manager) return line;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`ערוך: ${name(position.owner)}, ${META[position.slot].label}`}
      onPress={() =>
        // A day set by hand is edited as a whole day, not as a position.
        position.manual
          ? router.push({
              pathname: "/employee-day",
              params: { id: position.owner, day: position.day },
            })
          : router.push({
              pathname: "/position",
              params: {
                day: position.day,
                slot: position.slot,
                owner: position.owner,
              },
            })
      }
    >
      {line}
    </Pressable>
  );
}

export function SlotCard({ team, slot, positions, me, start, end }) {
  const meta = META[slot];
  return (
    <Card style={{ gap: 10 }}>
      <Row
        style={{ backgroundColor: meta.vividBg, borderRadius: 12, padding: 8 }}
      >
        <Feather name={meta.icon} size={18} color={meta.vividInk} />
        <T weight="heavy" style={[s.grow, { color: meta.vividInk }]}>
          {meta.label}
        </T>
        {!!start && (
          <T size={14} style={[s.numbers, { color: meta.vividInk }]}>
            {start}–{end}
          </T>
        )}
      </Row>
      {positions.length ? (
        positions.map((p) => (
          <PositionLine key={p.key} team={team} position={p} me={me} />
        ))
      ) : (
        <T muted>אין שיבוץ</T>
      )}
    </Card>
  );
}

export default function TeamDay({ team, day }) {
  const { addDraft, publish, notify } = useApp();
  const roster = dayRoster(team, day);
  const name = (id) => employeeName(team, id);
  const removeExtra = (x) => {
    const op = { kind: "extra.remove", id: x.id };
    const run = (action, message) =>
      action().then(
        () => notify(message),
        (e) => Alert.alert("הפעולה לא בוצעה", e.message),
      );
    Alert.alert(
      "להסיר את המשמרת?",
      `${name(x.employeeId)} · ${x.start}–${x.end}`,
      [
        { text: "ביטול", style: "cancel" },
        {
          text: "לטיוטה",
          onPress: () => run(() => addDraft([op]), "ההסרה נוספה לטיוטה"),
        },
        {
          text: "הסר עכשיו",
          style: "destructive",
          onPress: () =>
            run(
              () => publish([op], `הוסרה משמרת של ${name(x.employeeId)}`),
              "המשמרת הוסרה",
            ),
        },
      ],
    );
  };
  return (
    <View style={{ gap: 12 }}>
      {SLOTS.map((slot) => (
        <SlotCard
          key={slot}
          team={team}
          slot={slot}
          me={team.me}
          positions={roster.slots[slot]}
          start={team.hours[slot][0]}
          end={team.hours[slot][1]}
        />
      ))}
      {roster.extras.length > 0 && (
        <Card>
          <T weight="bold">משמרות בשעות חריגות</T>
          {roster.extras.map((x) => (
            <Row key={x.id || `${x.employeeId}${x.start}`}>
              <T style={s.grow}>
                {name(x.employeeId)}
                {x.note ? ` · ${x.note}` : ""}
              </T>
              <T size={14} muted style={s.numbers}>
                {x.start}–{x.end}
              </T>
              {team.manager && x.id && (
                <Button
                  title="הסר"
                  accessibilityLabel={`הסר את המשמרת של ${name(x.employeeId)}`}
                  onPress={() => removeExtra(x)}
                />
              )}
            </Row>
          ))}
        </Card>
      )}
      {team.manager && (
        <Button
          title="הוסף משמרת בשעות חריגות"
          icon="clock"
          onPress={() => router.push({ pathname: "/extra", params: { day } })}
        />
      )}
      {roster.resting.length > 0 && (
        <Row style={{ paddingHorizontal: 6 }}>
          <Feather name="home" size={16} color={META.off.vividBg} />
          <T muted>במנוחה: {roster.resting.map(name).join(", ")}</T>
        </Row>
      )}
    </View>
  );
}
