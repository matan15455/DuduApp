import React, { useMemo, useState } from "react";
import { PanResponder, Pressable, View } from "react-native";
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
import { applyOps } from "../../lib/ops";
import { Card, Row, s, Screen, T } from "../../components/ui";
import TeamDay from "../../components/TeamDay";
import TeamWeek, { DRAFT } from "../../components/TeamWeek";
import InboxBell from "../../components/InboxBell";
import ShiftPicker, { DraftBar } from "../../components/ShiftPicker";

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

function Arrow({ icon, label, onPress }) {
  const { theme } = useApp();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => ({
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? theme.accentSoft : theme.surface,
        borderWidth: 1,
        borderColor: theme.border,
      })}
    >
      <Feather name={icon} size={22} color={theme.ink} />
    </Pressable>
  );
}

/**
 * Previous / title / next. Away from the current week, "back to today"
 * takes the place of the second line, so the height never changes.
 */
function PeriodNav({
  title,
  subtitle,
  isCurrent,
  onPrev,
  onNext,
  onToday,
  unit,
}) {
  const { theme } = useApp();
  return (
    <Row style={{ gap: 8 }}>
      <Arrow icon="chevron-right" label={`${unit} הקודם`} onPress={onPrev} />
      <View style={{ flex: 1, minWidth: 0, alignItems: "center" }}>
        <T weight="heavy" size={17} style={s.center} numberOfLines={1}>
          {title}
        </T>
        {isCurrent ? (
          <T
            size={12}
            muted
            style={[s.center, { lineHeight: 20 }]}
            numberOfLines={1}
          >
            {subtitle}
          </T>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={onToday}
            hitSlop={6}
            style={{
              height: 20,
              justifyContent: "center",
              paddingHorizontal: 10,
              borderRadius: 10,
              backgroundColor: theme.accentSoft,
            }}
          >
            <T size={12} weight="bold" style={{ color: theme.accent }}>
              חזרה להיום
            </T>
          </Pressable>
        )}
      </View>
      <Arrow icon="chevron-left" label={`${unit} הבא`} onPress={onNext} />
    </Row>
  );
}

/** Week / day switch, with the managers' edit toggle in the same row. */
function ViewBar({ view, onView, manager, editing, onEdit }) {
  const { theme } = useApp();
  const tab = (key, label) => (
    <Pressable
      key={key}
      accessibilityRole="tab"
      accessibilityState={{ selected: view === key }}
      onPress={() => onView(key)}
      style={{
        flex: 1,
        height: 36,
        borderRadius: 10,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: view === key ? theme.surface : "transparent",
      }}
    >
      <T
        weight="bold"
        style={{ color: view === key ? theme.ink : theme.muted }}
      >
        {label}
      </T>
    </Pressable>
  );
  return (
    <Row style={{ gap: 8 }}>
      <Row
        style={{
          flex: 1,
          gap: 2,
          padding: 2,
          borderRadius: 12,
          backgroundColor: theme.soft,
        }}
      >
        {tab("week", "שבוע")}
        {tab("day", "יום")}
      </Row>
      {manager && view === "week" && (
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: editing }}
          accessibilityLabel={editing ? "סיום עריכה" : "מצב עריכה"}
          onPress={onEdit}
          style={({ pressed }) => ({
            flexDirection: "row-reverse",
            alignItems: "center",
            gap: 6,
            height: 40,
            paddingHorizontal: 12,
            borderRadius: 12,
            backgroundColor: editing ? DRAFT : theme.surface,
            borderWidth: editing ? 0 : 1,
            borderColor: theme.border,
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <Feather
            name={editing ? "check" : "edit-2"}
            size={16}
            color={editing ? "#FFFFFF" : theme.ink}
          />
          <T
            size={14}
            weight="bold"
            style={{ color: editing ? "#FFFFFF" : theme.ink }}
          >
            {editing ? "סיום" : "עריכה"}
          </T>
        </Pressable>
      )}
    </Row>
  );
}

export default function Team() {
  const { team, today, data, draft } = useApp();
  const [day, setDay] = useState(today);
  const [view, setView] = useState("week");
  const [selected, setSelected] = useState(null); // {id, day} being edited
  // Managers edit only in edit mode; otherwise a cell opens the day.
  const [editing, setEditing] = useState(false);
  const step = view === "week" ? 7 : 1;
  const move = (n) => {
    setSelected(null);
    setDay((d) => addDays(d, n * step));
  };
  // Swipe the board sideways to change week/day (RTL: right = next).
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          Math.abs(g.dx) > 24 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
        onPanResponderRelease: (_, g) => {
          const n = g.dx > 60 ? 1 : g.dx < -60 ? -1 : 0;
          if (!n) return;
          setSelected(null);
          setDay((d) => addDays(d, n * step));
        },
      }),
    [step],
  );
  const items = draft?.ops || [];
  // Managers see the board as it will be once the draft is published.
  const board = useMemo(
    () =>
      team?.manager && draft?.ops.length
        ? applyOps(
            team,
            draft.ops.map((d) => d.op),
          )
        : team,
    [team, draft],
  );
  // "employee|day" changed in the draft: those cells pulse.
  const changed = useMemo(() => {
    const set = new Set();
    for (const { op } of draft?.ops || [])
      for (const id of [op.employeeId, op.owner, op.filledBy])
        if (id && (op.date || op.from)) set.add(`${id}|${op.date || op.from}`);
    return set;
  }, [draft]);
  if (!team || !board) return null;
  const manager = team.manager;
  const chag = data.showHeb ? holiday(day) : "";
  const weekStart = addDays(day, -parse(day).getDay());
  const isCurrent =
    view === "week"
      ? weekStart === addDays(today, -parse(today).getDay())
      : day === today;
  const editMode = manager && editing && view === "week";
  const footer =
    manager && ((editMode && selected) || items.length) ? (
      <View style={{ gap: 12 }}>
        {editMode && selected && (
          <ShiftPicker
            key={`${selected.id}|${selected.day}`}
            id={selected.id}
            day={selected.day}
            onClose={() => setSelected(null)}
          />
        )}
        <DraftBar />
      </View>
    ) : undefined;

  return (
    <Screen
      title="צוות"
      action={<InboxBell />}
      footer={footer}
      style={{ gap: 8, paddingTop: 4, paddingBottom: 12 }}
    >
      <SyncLine />
      <ViewBar
        view={view}
        onView={(v) => {
          setSelected(null);
          setView(v);
        }}
        manager={manager}
        editing={editing}
        onEdit={() => {
          setSelected(null);
          setEditing((e) => !e);
        }}
      />
      <PeriodNav
        unit={view === "week" ? "השבוע" : "היום"}
        title={
          view === "week"
            ? `${shortDate(weekStart)}–${shortDate(addDays(weekStart, 6))}`
            : `${relativeDay(day, today)} · ${shortDate(day)}`
        }
        subtitle={
          data.showHeb
            ? `${hebrewDate(view === "week" ? weekStart : day)}${view === "day" && chag ? ` · ${chag}` : ""}`
            : longDate(day)
        }
        isCurrent={isCurrent}
        onPrev={() => move(-1)}
        onNext={() => move(1)}
        onToday={() => {
          setSelected(null);
          setDay(today);
        }}
      />
      <View {...swipe.panHandlers}>
        {view === "week" ? (
          <TeamWeek
            team={board}
            start={weekStart}
            today={today}
            selected={editMode ? selected : null}
            changed={manager ? changed : null}
            onCell={
              editMode
                ? (id, d) =>
                    setSelected((cur) =>
                      cur?.id === id && cur?.day === d ? null : { id, day: d },
                    )
                : null
            }
            onPickDay={(d) => {
              setSelected(null);
              setDay(d);
              setView("day");
            }}
          />
        ) : (
          <TeamDay team={board} day={day} />
        )}
      </View>
    </Screen>
  );
}
