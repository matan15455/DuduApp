import React, { useState } from "react";
import { Pressable, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../../state/AppProvider";
import {
  addDays,
  longDate,
  parse,
  relativeDay,
  shortDate,
} from "../../lib/schedule";
import { hebrewDate, holiday } from "../../lib/hebrew";
import { Button, Card, Row, s, Screen, T } from "../../components/ui";
import TeamDay from "../../components/TeamDay";
import TeamWeek from "../../components/TeamWeek";
import InboxBell from "../../components/InboxBell";

function SyncLine() {
  const { teamStatus, data, refreshTeam, theme, now } = useApp();
  if (teamStatus !== "offline") return null;
  const ago = data.teamSyncedAt
    ? Math.max(0, Math.round((now.getTime() - data.teamSyncedAt) / 60000))
    : null;
  return (
    <Pressable onPress={refreshTeam} accessibilityRole="button">
      <Card style={{ borderColor: theme.danger, paddingVertical: 12 }}>
        <Row>
          <Feather name="wifi-off" size={16} color={theme.danger} />
          <T size={14} style={s.grow}>
            לא מחובר · ייתכן שהסידור לא מעודכן
            {ago !== null
              ? ` (עודכן ${ago < 60 ? `לפני ${ago} דק׳` : `לפני ${Math.round(ago / 60)} שע׳`})`
              : ""}
          </T>
          <T size={13} muted>
            רענן
          </T>
        </Row>
      </Card>
    </Pressable>
  );
}

export default function Team() {
  const { team, today, data } = useApp();
  const [day, setDay] = useState(today);
  const [view, setView] = useState("day");
  if (!team) return null;
  const chag = data.showHeb ? holiday(day) : "";
  const weekStart = addDays(day, -parse(day).getDay());
  const step = view === "week" ? 7 : 1;
  return (
    <Screen title="צוות" action={<InboxBell />}>
      <SyncLine />
      <Row>
        <Button
          title="יום"
          selected={view === "day"}
          style={s.grow}
          onPress={() => setView("day")}
        />
        <Button
          title="שבוע"
          selected={view === "week"}
          style={s.grow}
          onPress={() => setView("week")}
        />
      </Row>
      <Row style={{ gap: 6 }}>
        <Button
          title="‹"
          accessibilityLabel={view === "week" ? "השבוע הקודם" : "היום הקודם"}
          style={{ width: 48, paddingHorizontal: 0 }}
          onPress={() => setDay(addDays(day, -step))}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T weight="heavy" size={18} style={s.center} numberOfLines={1}>
            {view === "week"
              ? `${shortDate(weekStart)}–${shortDate(addDays(weekStart, 6))}`
              : `${relativeDay(day, today)} · ${shortDate(day)}`}
          </T>
          <T size={12} muted style={s.center} numberOfLines={1}>
            {data.showHeb
              ? `${hebrewDate(view === "week" ? weekStart : day)}${view === "day" && chag ? ` · ${chag}` : ""}`
              : longDate(day)}
          </T>
        </View>
        <Button
          title="›"
          accessibilityLabel={view === "week" ? "השבוע הבא" : "היום הבא"}
          style={{ width: 48, paddingHorizontal: 0 }}
          onPress={() => setDay(addDays(day, step))}
        />
        {day !== today && <Button title="היום" onPress={() => setDay(today)} />}
      </Row>
      {view === "week" ? (
        <TeamWeek
          team={team}
          start={weekStart}
          today={today}
          onPickDay={(d) => {
            setDay(d);
            setView("day");
          }}
        />
      ) : (
        <TeamDay team={team} day={day} />
      )}
    </Screen>
  );
}
