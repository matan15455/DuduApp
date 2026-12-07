import React, { useState } from "react";
import { Pressable, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../../state/AppProvider";
import {
  addDays,
  longDate,
  META,
  parse,
  relativeDay,
  shortDate,
} from "../../lib/schedule";
import { hebrewDate, holiday } from "../../lib/hebrew";
import { nowAndNext } from "../../lib/team";
import { Button, Card, Row, s, Screen, T } from "../../components/ui";
import TeamDay, { PositionLine, time } from "../../components/TeamDay";
import TeamWeek from "../../components/TeamWeek";
import InboxBell from "../../components/InboxBell";

function left(ms) {
  const minutes = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(minutes / 60),
    m = minutes % 60;
  return h ? `${h}:${String(m).padStart(2, "0")} שעות` : `${m} דקות`;
}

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

function NowCard() {
  const { team, now, today, theme } = useApp();
  const { current, next } = nowAndNext(team, now);
  return (
    <Card style={{ gap: 10 }}>
      <T size={13} weight="bold" muted>
        עכשיו
      </T>
      {current.length ? (
        current.map((g) => (
          <View key={`${g.day}${g.slot}`} style={{ gap: 6 }}>
            <Row>
              <Feather name={META[g.slot].icon} size={18} />
              <T weight="heavy" size={18} style={s.grow}>
                {META[g.slot].label}
              </T>
              <T size={14} muted>
                נותרו {left(g.endAt.getTime() - now.getTime())}
              </T>
            </Row>
            {g.positions.map((p) => (
              <PositionLine key={p.key} team={team} position={p} me={team.me} />
            ))}
          </View>
        ))
      ) : (
        <T muted>אין משמרת פעילה כרגע</T>
      )}
      {next && (
        <View style={[s.line, { gap: 6, borderTopColor: theme.line }]}>
          <Row>
            <T size={13} weight="bold" muted style={s.grow}>
              הבאה · {META[next.slot].label}
            </T>
            <T size={13} muted>
              {relativeDay(next.day, today)} {time(next.startAt)}
            </T>
          </Row>
          {next.positions.map((p) => (
            <PositionLine key={p.key} team={team} position={p} me={team.me} />
          ))}
        </View>
      )}
    </Card>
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
      <NowCard />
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
