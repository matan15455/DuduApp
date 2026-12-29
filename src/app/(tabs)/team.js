import React, { useMemo, useState } from "react";
import { PanResponder, Pressable, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../../state/AppProvider";
import { addDays, longDate, parse, shortDate } from "../../lib/schedule";
import { hebrewDate } from "../../lib/hebrew";
import { applyOps } from "../../lib/ops";
import { Card, Row, s, Screen, T } from "../../components/ui";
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

/** Previous week / dates / next week. */
function PeriodNav({ title, subtitle, onPrev, onNext }) {
  return (
    <Row style={{ gap: 8 }}>
      <Arrow icon="chevron-right" label="השבוע הקודם" onPress={onPrev} />
      <View style={{ flex: 1, minWidth: 0, alignItems: "center" }}>
        <T weight="heavy" size={17} style={s.center} numberOfLines={1}>
          {title}
        </T>
        <T size={12} muted style={s.center} numberOfLines={1}>
          {subtitle}
        </T>
      </View>
      <Arrow icon="chevron-left" label="השבוע הבא" onPress={onNext} />
    </Row>
  );
}

/**
 * "Back to this week" and (managers) the edit switch. The row keeps its
 * height, so nothing below moves when the today button appears.
 */
function ToolBar({ showToday, onToday, manager, editing, onEdit }) {
  const { theme } = useApp();
  return (
    <Row style={{ height: 40, gap: 8 }}>
      {showToday && (
        <Pressable
          accessibilityRole="button"
          onPress={onToday}
          style={({ pressed }) => ({
            flexDirection: "row-reverse",
            alignItems: "center",
            gap: 6,
            height: 36,
            paddingHorizontal: 14,
            borderRadius: 18,
            backgroundColor: theme.accent,
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <Feather name="rotate-ccw" size={15} color="#FFFFFF" />
          <T size={14} weight="bold" style={{ color: "#FFFFFF" }}>
            חזרה להיום
          </T>
        </Pressable>
      )}
      <View style={s.grow} />
      {manager && (
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: editing }}
          accessibilityLabel={editing ? "סיום עריכה" : "מצב עריכה"}
          onPress={onEdit}
          style={({ pressed }) => ({
            flexDirection: "row-reverse",
            alignItems: "center",
            gap: 6,
            height: 36,
            paddingHorizontal: 14,
            borderRadius: 18,
            backgroundColor: editing ? DRAFT : theme.surface,
            borderWidth: editing ? 0 : 1,
            borderColor: theme.border,
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <Feather
            name={editing ? "check" : "edit-2"}
            size={15}
            color={editing ? "#FFFFFF" : theme.ink}
          />
          <T
            size={14}
            weight="bold"
            style={{ color: editing ? "#FFFFFF" : theme.ink }}
          >
            {editing ? "סיום עריכה" : "עריכה"}
          </T>
        </Pressable>
      )}
    </Row>
  );
}

export default function Team() {
  const { team, today, data, draft } = useApp();
  const [day, setDay] = useState(today);
  // In edit mode: the cell being edited. Otherwise: the cell (or day) last
  // tapped, highlighted so it is clear what was pressed.
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(false);
  const move = (n) => {
    setSelected(null);
    setDay((d) => addDays(d, n * 7));
  };
  // Swipe the board sideways to change week (RTL: right = next).
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          Math.abs(g.dx) > 24 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
        onPanResponderRelease: (_, g) => {
          const n = g.dx > 60 ? 1 : g.dx < -60 ? -1 : 0;
          if (!n) return;
          setSelected(null);
          setDay((d) => addDays(d, n * 7));
        },
      }),
    [],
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
  const weekStart = addDays(day, -parse(day).getDay());
  const weekEnd = addDays(weekStart, 6);
  const isCurrent = weekStart === addDays(today, -parse(today).getDay());
  const editMode = manager && editing;
  const toggle = (cell) =>
    setSelected((cur) =>
      cur?.id === cell.id && cur?.day === cell.day ? null : cell,
    );
  const footer =
    manager && ((editMode && selected?.id) || items.length) ? (
      <View style={{ gap: 12 }}>
        {editMode && selected?.id && (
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
      style={{ gap: 6, paddingTop: 4, paddingBottom: 12 }}
    >
      <SyncLine />
      <ToolBar
        showToday={!isCurrent}
        onToday={() => {
          setSelected(null);
          setDay(today);
        }}
        manager={manager}
        editing={editing}
        onEdit={() => {
          setSelected(null);
          setEditing((e) => !e);
        }}
      />
      <PeriodNav
        title={`${shortDate(weekStart)} – ${shortDate(weekEnd)}`}
        subtitle={
          data.showHeb
            ? `${hebrewDate(weekStart)} – ${hebrewDate(weekEnd)}`
            : longDate(weekStart)
        }
        onPrev={() => move(-1)}
        onNext={() => move(1)}
      />
      <View {...swipe.panHandlers}>
        <TeamWeek
          team={board}
          start={weekStart}
          today={today}
          selected={selected}
          changed={manager ? changed : null}
          onCell={(id, d) => toggle({ id, day: d })}
        />
      </View>
    </Screen>
  );
}
