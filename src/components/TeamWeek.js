import React, { useEffect, useState } from "react";
import { Animated, Pressable, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { addDays, DOW, META, parse } from "../lib/schedule";
import { crewLabel, crewOf, employeeDay } from "../lib/team";
import { Row, s, T } from "./ui";
import { BackupBadge, Legend } from "./bits";

const NAME_WIDTH = 52;
/** Day of the week as on a Hebrew calendar: יום א׳ … שבת. */
const WEEKDAY = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
/** Frame color of cells changed in the draft. */
export const DRAFT = "#A855F7";

/** A slow pulse for cells changed in the draft. */
function usePulse(active) {
  const [value] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!active) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(value, {
          toValue: 0.35,
          duration: 650,
          useNativeDriver: true,
        }),
        Animated.timing(value, {
          toValue: 1,
          duration: 650,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
      value.setValue(1);
    };
  }, [active, value]);
  return value;
}

/**
 * Everyone's week: one row per employee, one column per day.
 * selected: {id, day} of the cell being edited; changed: Set of "id|day" in
 * the draft (they pulse); onCell(id, day) when a cell is tapped.
 */
export default function TeamWeek({
  team,
  start,
  today,
  selected,
  changed,
  onCell,
}) {
  const { theme } = useApp();
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const people = team.employees.filter((e) => e.active !== false);
  const pulse = usePulse(!!changed?.size);
  const cell = /** @type {const} */ ({
    flex: 1,
    minWidth: 0,
    alignItems: "center",
  });
  // Rows grouped by crew, as managers set them under "עובדים" (anyone
  // without a crew, e.g. a fixed-hours manager, comes last).
  const groups = [
    ...team.crews.map((c) => ({
      key: c.id,
      name: crewLabel(c),
      members: people.filter((e) => crewOf(team, e.id, start)?.id === c.id),
    })),
    {
      key: "none",
      name: "ללא משמרת",
      members: people.filter((e) => !crewOf(team, e.id, start)),
    },
  ].filter((g) => g.members.length);
  const renderRow = (e) => {
    const rowActive = selected?.id === e.id;
    return (
      <Row key={e.id} style={{ gap: 3 }}>
        <T
          size={13}
          weight={rowActive || e.id === team.me ? "heavy" : "bold"}
          numberOfLines={1}
          style={{
            width: NAME_WIDTH,
            paddingVertical: 4,
            borderRadius: 8,
            textAlign: "center",
            overflow: "hidden",
            backgroundColor: rowActive ? theme.ink : "transparent",
            color: rowActive
              ? theme.bg
              : e.id === team.me
                ? theme.accent
                : theme.ink,
          }}
        >
          {e.name}
        </T>
        {days.map((d) => {
          const info = employeeDay(team, e.id, d);
          const meta = META[info.type];
          const isSelected = rowActive && selected.day === d;
          const isChanged = changed?.has(`${e.id}|${d}`);
          const body = (
            <View
              style={{
                height: 34,
                alignSelf: "stretch",
                justifyContent: "center",
                alignItems: "center",
                borderRadius: 9,
                backgroundColor:
                  info.work || info.type === "absent"
                    ? meta.vividBg
                    : "transparent",
                borderWidth: info.work || info.type === "absent" ? 0 : 1,
                borderColor: theme.line,
                overflow: "hidden",
              }}
            >
              <Feather
                name={/** @type {any} */ (meta.icon)}
                size={15}
                color={
                  info.work || info.type === "absent"
                    ? meta.vividInk
                    : META.off.vividBg
                }
              />
              {meta.secondaryBg && (
                <View
                  style={{
                    position: "absolute",
                    bottom: 0,
                    left: 0,
                    right: 0,
                    height: 4,
                    backgroundColor: meta.secondaryBg,
                  }}
                />
              )}
            </View>
          );
          return (
            <Pressable
              key={d}
              onPress={() => onCell?.(e.id, d)}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={`${e.name}, ${DOW[parse(d).getDay()]}: ${meta.label}${info.covering.length ? ", מגבה" : ""}${isChanged ? ", שונה בטיוטה" : ""}`}
              style={({ pressed }) => [
                cell,
                {
                  // Border + padding stay 5 so cells never shift.
                  padding: isSelected ? 2 : 3,
                  borderRadius: 11,
                  // Selected: thick dark frame. In the draft: thin purple
                  // frame (and a pulse). While pressed: accent frame.
                  borderWidth: isSelected ? 3 : 2,
                  borderColor: isSelected
                    ? theme.ink
                    : pressed
                      ? theme.accent
                      : isChanged
                        ? DRAFT
                        : "transparent",
                  transform: [
                    { scale: isSelected ? 1.08 : pressed ? 0.92 : 1 },
                  ],
                  zIndex: isSelected ? 2 : 0,
                },
              ]}
            >
              {isChanged ? (
                <Animated.View style={{ alignSelf: "stretch", opacity: pulse }}>
                  {body}
                </Animated.View>
              ) : (
                body
              )}
              {info.covering.length > 0 && <BackupBadge />}
            </Pressable>
          );
        })}
      </Row>
    );
  };
  return (
    <>
      <View
        style={{
          backgroundColor: theme.surface,
          borderColor: theme.line,
          borderWidth: 1,
          borderRadius: 18,
          paddingVertical: 6,
          paddingHorizontal: 4,
          gap: 4,
        }}
      >
        <Row style={{ gap: 3 }}>
          <View style={{ width: NAME_WIDTH }} />
          {days.map((d) => {
            const active = selected?.day === d;
            return (
              // Day headers are labels only; they highlight with the selected cell.
              <View
                key={d}
                accessibilityRole="header"
                accessibilityLabel={`יום ${DOW[parse(d).getDay()]}`}
                style={[
                  cell,
                  {
                    paddingVertical: 4,
                    borderRadius: 10,
                    backgroundColor: active
                      ? theme.ink
                      : d === today
                        ? theme.accentSoft
                        : undefined,
                  },
                ]}
              >
                <T
                  size={15}
                  weight="heavy"
                  style={{ color: active ? theme.bg : theme.ink }}
                >
                  {WEEKDAY[parse(d).getDay()]}
                </T>
                <T
                  size={11}
                  weight="bold"
                  style={[
                    s.numbers,
                    { color: active ? theme.bg : theme.muted },
                  ]}
                >
                  {parse(d).getDate()}.{parse(d).getMonth() + 1}
                </T>
              </View>
            );
          })}
        </Row>
        {groups.map((g, i) => (
          // A small label on a thin line: crews stay apart without scrolling.
          <View key={g.key} style={{ gap: 2 }}>
            <Row style={{ gap: 6, marginTop: i ? 2 : 0 }}>
              <T size={10} weight="bold" muted>
                {g.name}
              </T>
              <View
                style={{ flex: 1, height: 1, backgroundColor: theme.border }}
              />
            </Row>
            {g.members.map(renderRow)}
          </View>
        ))}
      </View>
      {/* The key sits under the board, not inside it. */}
      <View style={{ paddingHorizontal: 6, paddingTop: 8 }}>
        <Legend draft={!!changed} draftColor={DRAFT} rest={false} shifts />
      </View>
    </>
  );
}
