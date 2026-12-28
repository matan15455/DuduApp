// Colorful building blocks: big action tiles, shift chips, name chips and
// status pills — less text, more color.
import React from "react";
import { Pressable, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { DOW, META, parse, shortDate } from "../lib/schedule";
import { Row, s, T } from "./ui";

/** A large colored button for a main action. */
export function Tile({
  title,
  icon,
  color,
  ink = "#FFFFFF",
  onPress,
  style = undefined,
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => [
        {
          flex: 1,
          minHeight: 96,
          borderRadius: 22,
          padding: 16,
          justifyContent: "space-between",
          backgroundColor: color,
          opacity: pressed ? 0.75 : 1,
        },
        style,
      ]}
    >
      <Feather name={icon} size={26} color={ink} />
      <T size={18} weight="heavy" style={{ color: ink }}>
        {title}
      </T>
    </Pressable>
  );
}

/** A shift as a colored chip: icon, shift name and day. */
export function ShiftChip({
  date,
  slot,
  onPress = undefined,
  selected = false,
  dim = false,
}) {
  const meta = META[slot] || META.off;
  const body = (
    <Row
      style={{
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 16,
        backgroundColor: meta.vividBg,
        borderWidth: 3,
        borderColor: selected ? meta.vividInk : meta.vividBg,
        opacity: dim ? 0.45 : 1,
      }}
    >
      <Feather name={meta.icon} size={18} color={meta.vividInk} />
      <T weight="heavy" style={{ color: meta.vividInk }}>
        {meta.label}
      </T>
      <T style={[s.grow, { color: meta.vividInk }]} numberOfLines={1}>
        {date ? `${DOW[parse(date).getDay()]} ${shortDate(date)}` : ""}
      </T>
      {selected && (
        <Feather name="check-circle" size={18} color={meta.vividInk} />
      )}
    </Row>
  );
  if (!onPress) return body;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
    >
      {body}
    </Pressable>
  );
}

const AVATARS = [
  "#2455E8",
  "#FF851B",
  "#A855F7",
  "#14A38B",
  "#E8455B",
  "#C99A00",
  "#3D8BFF",
];
/** A stable color per employee, by their place in the team list. */
export function avatarColor(team, id) {
  const i = Math.max(
    0,
    team.employees.findIndex((e) => e.id === id),
  );
  return AVATARS[i % AVATARS.length];
}

/** A person as a round colored initial and name; selectable. */
export function NameChip({
  team,
  id,
  name,
  selected = false,
  onPress,
  badge = "",
  compact = false,
}) {
  const color = avatarColor(team, id);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={name}
      onPress={onPress}
      style={{
        alignItems: "center",
        gap: 6,
        // Compact fits five or six people in one row of a phone.
        width: compact ? 60 : 76,
        paddingVertical: compact ? 4 : 8,
        borderRadius: 18,
        backgroundColor: selected ? color + "22" : "transparent",
        borderWidth: 2,
        borderColor: selected ? color : "transparent",
      }}
    >
      <View
        style={{
          width: compact ? 38 : 48,
          height: compact ? 38 : 48,
          borderRadius: compact ? 19 : 24,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: color,
        }}
      >
        {selected ? (
          <Feather name="check" size={24} color="#FFFFFF" />
        ) : (
          <T size={20} weight="heavy" style={{ color: "#FFFFFF" }}>
            {name.slice(0, 1)}
          </T>
        )}
      </View>
      <T size={14} weight="bold" numberOfLines={1}>
        {name}
      </T>
      {!!badge && (
        <T size={11} muted numberOfLines={1}>
          {badge}
        </T>
      )}
    </Pressable>
  );
}

/** A short colored status. tone: ok | wait | bad | done */
export function Pill({ text, tone = "wait" }) {
  const colors = {
    ok: ["#35E875", "#062A14"],
    wait: ["#FFE000", "#211B00"],
    bad: ["#FF6B6B", "#2A0606"],
    done: ["#D6D3CD", "#3A3833"],
  }[tone];
  return (
    <View
      style={{
        alignSelf: "flex-end",
        borderRadius: 12,
        paddingHorizontal: 10,
        paddingVertical: 3,
        backgroundColor: colors[0],
      }}
    >
      <T size={13} weight="bold" style={{ color: colors[1] }}>
        {text}
      </T>
    </View>
  );
}

/** Color of the backup marker. */
export const BACKUP = "#0F9F8F";

/** Corner badge on a day the employee works as someone's backup. */
export function BackupBadge({ size = 16 }) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: -3,
        left: -3,
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: BACKUP,
        borderWidth: 2,
        borderColor: "#FFFFFF",
        zIndex: 3,
      }}
    >
      <Feather name="repeat" size={size - 8} color="#FFFFFF" />
    </View>
  );
}

/**
 * Key for the boards: rest day (by the rotation), absence (a work day not
 * worked), a backup day, and (managers) a change waiting in the draft.
 */
export function Legend({
  draft = false,
  draftColor = "#A855F7",
  rest = true,
  shifts = false,
}) {
  const item = (key, swatch, label) => (
    <Row key={key} style={{ gap: 4 }}>
      {swatch}
      <T size={11} muted>
        {label}
      </T>
    </Row>
  );
  const box = (bg, icon, ink, stripe = null) => (
    <View
      style={{
        width: 18,
        height: 18,
        borderRadius: 5,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: bg,
        overflow: "hidden",
      }}
    >
      <Feather name={icon} size={11} color={ink} />
      {stripe && (
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: 3,
            backgroundColor: stripe,
          }}
        />
      )}
    </View>
  );
  const line = (children) => (
    <View
      style={{
        flexDirection: "row-reverse",
        flexWrap: "wrap",
        columnGap: 10,
        rowGap: 4,
        direction: "ltr",
      }}
    >
      {children}
    </View>
  );
  // Part 1: marks on a day. Part 2 (optional): what each shift icon means.
  const marks = line(
    <>
      {rest &&
        item(
          "off",
          box(META.off.vividBg, META.off.icon, META.off.vividInk),
          "חופש לפי הסבב",
        )}
      {item(
        "absent",
        box(META.absent.vividBg, META.absent.icon, META.absent.vividInk),
        "היעדרות",
      )}
      {item(
        "backup",
        <View style={{ width: 18, height: 18 }}>
          <BackupBadge size={18} />
        </View>,
        "מגבה",
      )}
      {draft &&
        item(
          "draft",
          <View
            style={{
              width: 18,
              height: 18,
              borderRadius: 5,
              borderWidth: 2,
              borderColor: draftColor,
            }}
          />,
          "בטיוטה",
        )}
    </>,
  );
  if (!shifts) return marks;
  const types = [
    ["morning", "בוקר"],
    ["afternoon", "צהריים"],
    ["night", "לילה"],
    ["off", "חופש"],
    ["morningAfternoon", "בוקר+צהריים"],
    ["afternoonNight", "צהריים+לילה"],
    ["special", "שעות אחרות"],
  ];
  return (
    <View style={{ gap: 6 }}>
      {marks}
      <View style={{ height: 1, backgroundColor: "#8883" }} />
      {line(
        types.map(([t, label]) =>
          item(
            t,
            box(
              META[t].vividBg,
              META[t].icon,
              META[t].vividInk,
              META[t].secondaryBg,
            ),
            label,
          ),
        ),
      )}
    </View>
  );
}
