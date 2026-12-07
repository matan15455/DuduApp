import React, { useState } from "react";
import { Pressable, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../../state/AppProvider";
import {
  addDays,
  longDate,
  META,
  relativeDay,
  shortDate,
} from "../../lib/schedule";
import { hebrewDate, holiday } from "../../lib/hebrew";
import { nowAndNext } from "../../lib/team";
import { Button, Card, Row, s, Screen, T } from "../../components/ui";
import TeamDay, { PositionLine, time } from "../../components/TeamDay";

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
  if (!team) return null;
  const chag = data.showHeb ? holiday(day) : "";
  return (
    <Screen title="צוות">
      <SyncLine />
      <NowCard />
      <Row style={{ gap: 6 }}>
        <Button
          title="‹"
          style={{ width: 48, paddingHorizontal: 0 }}
          onPress={() => setDay(addDays(day, -1))}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T weight="heavy" size={18} style={s.center} numberOfLines={1}>
            {relativeDay(day, today)} · {shortDate(day)}
          </T>
          <T size={12} muted style={s.center} numberOfLines={1}>
            {data.showHeb
              ? `${hebrewDate(day)}${chag ? ` · ${chag}` : ""}`
              : longDate(day)}
          </T>
        </View>
        <Button
          title="›"
          style={{ width: 48, paddingHorizontal: 0 }}
          onPress={() => setDay(addDays(day, 1))}
        />
        {day !== today && <Button title="היום" onPress={() => setDay(today)} />}
      </Row>
      <TeamDay team={team} day={day} />
    </Screen>
  );
}
