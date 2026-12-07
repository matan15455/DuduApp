import React from "react";
import { Pressable, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { addDays, DOW, META, parse } from "../lib/schedule";
import { employeeDay, positions } from "../lib/team";
import { Row, T } from "./ui";

const NAME_WIDTH = 52;

/** Everyone's week at a glance: one row per employee, one column per day. */
export default function TeamWeek({ team, start, today, onPickDay }) {
  const { theme } = useApp();
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const people = team.employees.filter((e) => e.active !== false);
  const gaps = Object.fromEntries(
    days.map((d) => [
      d,
      positions(team, d).filter((p) => p.status === "vacant").length,
    ]),
  );
  const cell = /** @type {const} */ ({
    flex: 1,
    minWidth: 0,
    alignItems: "center",
  });
  return (
    <View
      style={{
        backgroundColor: theme.surface,
        borderColor: theme.line,
        borderWidth: 1,
        borderRadius: 22,
        paddingVertical: 10,
        paddingHorizontal: 6,
        gap: 6,
      }}
    >
      <Row style={{ gap: 3 }}>
        <View style={{ width: NAME_WIDTH }} />
        {days.map((d) => (
          <Pressable
            key={d}
            onPress={() => onPickDay(d)}
            accessibilityRole="button"
            accessibilityLabel={`יום ${DOW[parse(d).getDay()]}`}
            style={[
              cell,
              {
                paddingVertical: 4,
                borderRadius: 10,
                backgroundColor: d === today ? theme.accentSoft : undefined,
              },
            ]}
          >
            <T size={12} weight="bold" muted>
              {DOW[parse(d).getDay()].slice(0, 1)}׳
            </T>
            <T size={13} weight="bold">
              {parse(d).getDate()}
            </T>
            {gaps[d] > 0 && (
              <View
                style={{
                  marginTop: 2,
                  paddingHorizontal: 5,
                  borderRadius: 8,
                  backgroundColor: theme.danger,
                }}
              >
                <T size={11} weight="bold" style={{ color: "#FFF" }}>
                  חסר {gaps[d]}
                </T>
              </View>
            )}
          </Pressable>
        ))}
      </Row>
      {people.map((e) => (
        <Row key={e.id} style={{ gap: 3 }}>
          <T
            size={13}
            weight={e.id === team.me ? "heavy" : "bold"}
            numberOfLines={1}
            style={{
              width: NAME_WIDTH,
              color: e.id === team.me ? theme.accent : theme.ink,
            }}
          >
            {e.name}
          </T>
          {days.map((d) => {
            const info = employeeDay(team, e.id, d);
            const meta = META[info.type];
            const away = !info.work && info.absent;
            return (
              <Pressable
                key={d}
                onPress={() => onPickDay(d)}
                accessibilityRole="button"
                accessibilityLabel={`${e.name}, ${DOW[parse(d).getDay()]}: ${away ? "נעדר" : meta.label}${info.covering.length ? ", מגבה" : ""}`}
                style={[
                  cell,
                  {
                    height: 38,
                    justifyContent: "center",
                    borderRadius: 9,
                    backgroundColor: away
                      ? theme.soft
                      : info.work
                        ? meta.vividBg
                        : "transparent",
                    borderWidth: away || !info.work ? 1 : 0,
                    borderColor: away ? theme.border : theme.line,
                    overflow: "hidden",
                  },
                ]}
              >
                <Feather
                  name={away ? "user-x" : /** @type {any} */ (meta.icon)}
                  size={15}
                  color={
                    away
                      ? theme.muted
                      : info.work
                        ? meta.vividInk
                        : META.off.vividBg
                  }
                />
                {info.covering.length > 0 && (
                  <View
                    style={{
                      position: "absolute",
                      top: 3,
                      left: 3,
                      width: 7,
                      height: 7,
                      borderRadius: 4,
                      backgroundColor: theme.ink,
                    }}
                  />
                )}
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
              </Pressable>
            );
          })}
        </Row>
      ))}
      <Row style={{ gap: 12, paddingTop: 4, paddingHorizontal: 4 }}>
        <Row style={{ gap: 4 }}>
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 4,
              backgroundColor: theme.ink,
            }}
          />
          <T size={11} muted>
            מגבה
          </T>
        </Row>
        <Row style={{ gap: 4 }}>
          <Feather name="user-x" size={12} color={theme.muted} />
          <T size={11} muted>
            נעדר
          </T>
        </Row>
      </Row>
    </View>
  );
}
