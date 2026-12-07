// Requests: what waits for my answer, my requests, and new ones.
import React, { useState } from "react";
import { Alert } from "react-native";
import { router } from "expo-router";
import { useApp } from "../../state/AppProvider";
import { DOW, META, parse, shortDate } from "../../lib/schedule";
import { employeeName } from "../../lib/team";
import { waitingForMe } from "../../lib/requests";
import { respondOffer } from "../../services/team";
import { Button, Card, Row, s, Screen, Section, T } from "../../components/ui";
import InboxBell from "../../components/InboxBell";
import RequestCard from "../../components/RequestCard";

const line = (item) =>
  `${DOW[parse(item.date).getDay()]} ${shortDate(item.date)} · ${META[item.slot].label}`;

export default function Requests() {
  const { team, requests, requestAction, notify, now, theme } = useApp();
  const [busy, setBusy] = useState("");
  if (!team) return null;
  const name = (id) => employeeName(team, id);
  const mine = (requests?.mine || []).filter((r) => r.requester === team.me);
  const waiting = waitingForMe(requests?.mine || [], team.me, now);

  async function answer(w, accept) {
    setBusy(w.offer.id);
    try {
      await requestAction(() => respondOffer(w.offer.id, accept));
      notify(accept ? "תודה! האחראים עודכנו" : "התשובה נשלחה");
    } catch (e) {
      Alert.alert("לא נשלח", e.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <Screen title="בקשות" action={<InboxBell />}>
      <Row style={{ flexWrap: "wrap" }}>
        <Button
          title="חופשה / מילואים"
          icon="sun"
          style={s.grow}
          onPress={() =>
            router.push({
              pathname: "/request-new",
              params: { kind: "absence" },
            })
          }
        />
        <Button
          title="החלפה"
          icon="repeat"
          style={s.grow}
          onPress={() =>
            router.push({ pathname: "/request-new", params: { kind: "swap" } })
          }
        />
      </Row>
      <Button
        title="אני חולה / נקראתי למילואים"
        icon="thermometer"
        onPress={() =>
          router.push({ pathname: "/request-new", params: { kind: "report" } })
        }
      />

      {waiting.length > 0 && (
        <Section>ממתין לתשובתך ({waiting.length})</Section>
      )}
      {waiting.map((w) => {
        const r = w.request;
        const swapLines =
          w.partner &&
          r.items.map((i) =>
            i.owner === team.me
              ? `${name(r.requester)} ייקח ממך: ${line(i)}`
              : `אתה תיקח: ${line(i)}`,
          );
        return (
          <Card
            key={w.offer.id}
            style={{
              gap: 8,
              borderColor: r.kind === "report" ? theme.danger : theme.accent,
            }}
          >
            <T weight="bold">
              {w.partner
                ? `${name(r.requester)}: ${r.kind === "swap" ? "בקשת החלפה" : "מבקש שתיקח משמרת"}`
                : `${name(w.item.owner)} צריך גיבוי${r.kind === "report" ? " (דחוף)" : ""}`}
            </T>
            {w.partner ? (
              swapLines.map((l) => <T key={l}>{l}</T>)
            ) : (
              <T>{line(w.item)}</T>
            )}
            <Row>
              <Button
                title={w.partner ? "מסכים" : "אני יכול"}
                primary
                style={s.grow}
                disabled={!!busy}
                onPress={() => answer(w, true)}
              />
              <Button
                title={w.partner ? "לא מסכים" : "לא יכול"}
                style={s.grow}
                disabled={!!busy}
                onPress={() => answer(w, false)}
              />
            </Row>
            <Button
              title="פרטים"
              onPress={() =>
                router.push({ pathname: "/request", params: { id: r.id } })
              }
            />
          </Card>
        );
      })}

      <Section>הבקשות שלי</Section>
      {!mine.length && <T muted>אין בקשות עדיין.</T>}
      {mine.map((r) => (
        <RequestCard
          key={r.id}
          team={team}
          request={r}
          onPress={() =>
            router.push({ pathname: "/request", params: { id: r.id } })
          }
        />
      ))}
      {!requests && <T muted>טוען…</T>}
    </Screen>
  );
}
