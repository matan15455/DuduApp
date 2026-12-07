// Manager home: everything that needs attention.
import React from "react";
import { Pressable } from "react-native";
import { router } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../../state/AppProvider";
import { addDays, DOW, META, parse, shortDate } from "../../lib/schedule";
import { employeeName, vacancies } from "../../lib/team";
import { applyOps, ATTENTION_DAYS } from "../../lib/ops";
import { Button, Card, Row, s, Screen, Section, T } from "../../components/ui";
import InboxBell from "../../components/InboxBell";
import RequestCard from "../../components/RequestCard";

export default function Manage() {
  const { team, draft, requests, today, theme } = useApp();
  if (!team?.manager) return null;
  // Pending requests first; recent sickness reports stay visible for cover.
  const openRequests = [...(requests?.open || [])].sort(
    (a, b) =>
      (a.status === "pending" ? 0 : 1) - (b.status === "pending" ? 0 : 1),
  );
  const items = draft?.ops || [];
  const until = addDays(today, ATTENTION_DAYS);
  const gaps = vacancies(team, today, until);
  // Gaps the draft already solves are shown as handled.
  const planned = applyOps(
    team,
    items.map((d) => d.op),
  );
  const open = new Set(vacancies(planned, today, until).map((p) => p.key));
  const name = (id) => employeeName(team, id);
  return (
    <Screen title="ניהול" subtitle="מה דורש טיפול" action={<InboxBell />}>
      <Pressable
        onPress={() => router.push("/draft")}
        accessibilityRole="button"
      >
        <Card style={{ borderColor: items.length ? theme.accent : undefined }}>
          <Row>
            <Feather name="edit-3" size={20} color={theme.accent} />
            <T size={18} weight="bold" style={s.grow}>
              טיוטה
            </T>
            <T weight="bold">
              {items.length ? `${items.length} ממתינים לפרסום` : "ריקה"}
            </T>
          </Row>
          {items.some((d) => d.stale) && (
            <T size={14} style={{ color: theme.danger }}>
              יש שינויים שדורשים בדיקה
            </T>
          )}
        </Card>
      </Pressable>
      {openRequests.length > 0 && (
        <Section>בקשות ודיווחים ({openRequests.length})</Section>
      )}
      {openRequests.map((r) => (
        <RequestCard
          key={r.id}
          team={team}
          request={r}
          showRequester
          onPress={() =>
            router.push({ pathname: "/request", params: { id: r.id } })
          }
        />
      ))}
      <Section>
        חוסרים ב־{ATTENTION_DAYS} הימים הקרובים ({gaps.length})
      </Section>
      {!gaps.length && (
        <Card>
          <Row>
            <Feather name="check-circle" size={18} color={theme.accent} />
            <T>כל המשמרות מאוישות</T>
          </Row>
        </Card>
      )}
      {gaps.map((p) => (
        <Pressable
          key={p.key}
          accessibilityRole="button"
          onPress={() =>
            router.push({
              pathname: "/position",
              params: { day: p.day, slot: p.slot, owner: p.owner },
            })
          }
        >
          <Card
            style={{
              borderColor: open.has(p.key) ? theme.danger : theme.line,
              gap: 4,
            }}
          >
            <Row>
              <T weight="bold" style={s.grow}>
                {DOW[parse(p.day).getDay()]} {shortDate(p.day)} ·{" "}
                {META[p.slot].label}
              </T>
              <T
                size={13}
                weight="bold"
                style={{ color: open.has(p.key) ? theme.danger : theme.accent }}
              >
                {open.has(p.key) ? "חסר מגבה" : "פתור בטיוטה"}
              </T>
            </Row>
            <T muted>{name(p.owner)} נעדר</T>
          </Card>
        </Pressable>
      ))}
      <Section>כלים</Section>
      <Button
        title="לוח הצוות"
        icon="grid"
        onPress={() => router.navigate("/team")}
      />
      <Button
        title="ייבוא סידור מ־Excel"
        icon="upload"
        onPress={() => router.push("/team-import")}
      />
      <Button
        title="היסטוריית שינויים"
        icon="clock"
        onPress={() => router.push("/history")}
      />
      <Button
        title="עובדים והרכבים"
        icon="users"
        onPress={() => router.push("/employees")}
      />
    </Screen>
  );
}
