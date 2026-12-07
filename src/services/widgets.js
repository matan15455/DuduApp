import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import {
  addDays,
  dayInfo,
  iso,
  META,
  nextShift,
  relativeDay,
  shortDate,
  shiftStart,
  teamOf,
} from "../lib/schedule";
import { holiday } from "../lib/hebrew";
import { employeeName, nowAndNext, positions } from "../lib/team";

export function widgetMeta(type) {
  const meta = META[type];
  return meta.secondaryBg
    ? { ...meta, vividBg: "#FF003D", vividInk: "#190008" }
    : meta;
}

export function widgetsAvailable() {
  return (
    Platform.OS === "ios" && requireOptionalNativeModule("ExpoWidgets") !== null
  );
}

export function widgetProps(data, now) {
  const today = iso(now),
    next = nextShift(data, now);
  return {
    theme: data.theme,
    next: next
      ? {
          label: META[next.type].label,
          fill: widgetMeta(next.type).vividBg,
          ink: widgetMeta(next.type).vividInk,
          stripe: META[next.type].secondaryBg || "",
          symbol: META[next.type].symbol,
          when: `${relativeDay(next.day, today)} · ${shortDate(next.day)}`,
          start: next.start,
          hours: next.hours,
          customHours: next.customHours,
        }
      : null,
    rows: Array.from({ length: 7 }, (_, index) => {
      const day = addDays(today, index),
        info = dayInfo(data, day);
      return {
        day,
        date: shortDate(day),
        customHours: info.customHours,
        label: META[info.type].label,
        fill: widgetMeta(info.type).vividBg,
        ink: widgetMeta(info.type).vividInk,
        stripe: META[info.type].secondaryBg || "",
        symbol: META[info.type].symbol,
        when: index === 2 ? "מחרתיים" : relativeDay(day, today),
        hours: info.work ? info.hours : "—",
        holiday: data.showHeb ? holiday(day) : "",
      };
    }),
  };
}
export function syncWidgets(data) {
  if (!data.configured || !widgetsAvailable()) return;
  // Importing this module creates a native widget immediately. Keep it behind
  // the capability check, including when reached through the background task.
  const ShiftsWidget = require("../widgets/ShiftsWidget").default;
  const now = new Date(),
    moments = [now];
  // Midnight updates today's rows; shift-start updates the next-shift card.
  for (let n = 0; n < 40; n++) {
    const day = addDays(iso(now), n),
      midnight = new Date(`${day}T00:00:00`),
      info = dayInfo(data, day);
    if (midnight > now) moments.push(midnight);
    if (info.work && shiftStart(info) > now) moments.push(shiftStart(info));
  }
  moments.sort((a, b) => a.getTime() - b.getTime());
  ShiftsWidget.updateTimeline([
    ...moments.map((date) => ({ date, props: widgetProps(data, date) })),
    {
      date: new Date(`${addDays(iso(now), 40)}T00:00:00`),
      props: { theme: data.theme, expired: true },
    },
  ]);
  const team = teamOf(data);
  if (team) {
    const TeamWidget = require("../widgets/TeamWidget").default;
    TeamWidget.updateTimeline(teamTimeline(team, data.theme, now));
  }
}

const time = (date) =>
  `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

/** One shift group for the team widget: who, and whether someone is missing. */
function groupProps(team, g, today) {
  const meta = widgetMeta(g.slot);
  return {
    label: META[g.slot].label,
    symbol: META[g.slot].symbol,
    fill: meta.vividBg,
    ink: meta.vividInk,
    when: `${g.day === today ? "" : `${relativeDay(g.day, today)} `}${time(g.startAt)}–${time(g.endAt)}`,
    names: g.positions
      .filter((p) => p.status !== "absent")
      .map((p) =>
        p.status === "vacant"
          ? `חסר (${employeeName(team, p.owner)})`
          : employeeName(team, p.filledBy),
      )
      .join(" · "),
    gap: g.positions.some((p) => p.status === "vacant"),
  };
}

/** Team widget props at a moment: the shift(s) on now and the next one. */
export function teamWidgetProps(team, theme, at) {
  const { current, next } = nowAndNext(team, at);
  const today = iso(at);
  return {
    theme,
    now: current.map((g) => groupProps(team, g, today)),
    next: next ? groupProps(team, next, today) : null,
  };
}

/** Entries at every shift start and end over the next days. */
export function teamTimeline(team, theme, now, days = 4) {
  const expiry = new Date(`${addDays(iso(now), days)}T00:00:00`);
  const moments = new Set([now.getTime()]);
  for (let n = -1; n <= days; n++) {
    const day = addDays(iso(now), n);
    for (const p of positions(team, day))
      for (const t of [p.startAt, p.endAt])
        if (t > now && t < expiry) moments.add(t.getTime());
  }
  const sorted = [...moments].sort((a, b) => a - b).map((t) => new Date(t));
  return [
    ...sorted.map((date) => ({
      date,
      props: teamWidgetProps(team, theme, date),
    })),
    { date: expiry, props: { theme, expired: true } },
  ];
}
