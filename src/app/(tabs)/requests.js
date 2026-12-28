// Requests: what waits for my answer, my requests, and new ones.
import React, { useState } from "react";
import { Alert, View } from "react-native";
import { router } from "expo-router";
import { useApp } from "../../state/AppProvider";
import { META } from "../../lib/schedule";
import { employeeName } from "../../lib/team";
import { waitingForMe } from "../../lib/requests";
import { respondOffer } from "../../services/team";
import { Button, Card, Row, s, Screen, Section, T } from "../../components/ui";
import { ShiftChip, Tile } from "../../components/bits";
import InboxBell from "../../components/InboxBell";
import RequestCard from "../../components/RequestCard";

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
      notify(accept ? "תודה! נשלח לאחראים" : "התשובה נשלחה");
    } catch (e) {
      Alert.alert("לא נשלח", e.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <Screen title="בקשות" action={<InboxBell />}>
      <Row style={{ gap: 12 }}>
        <Tile
          title="היעדרות"
          icon="user-x"
          color={META.absent.vividBg}
          ink={META.absent.vividInk}
          onPress={() =>
            router.push({
              pathname: "/request-new",
              params: { kind: "absence" },
            })
          }
        />
        <Tile
          title="החלפה"
          icon="repeat"
          color={META.afternoon.vividBg}
          ink={META.afternoon.vividInk}
          onPress={() =>
            router.push({ pathname: "/request-new", params: { kind: "swap" } })
          }
        />
      </Row>

      {waiting.length > 0 && <Section>מחכה לתשובה שלך</Section>}
      {waiting.map((w) => {
        const r = w.request;
        const swap = w.partner;
        return (
          <Card
            key={w.offer.id}
            style={{ gap: 10, borderColor: theme.accent, borderWidth: 2 }}
          >
            <T size={17} weight="heavy">
              {swap
                ? `${name(r.requester)} רוצה ${r.kind === "swap" ? "להחליף איתך" : "שתיקח משמרת"}`
                : `${name(w.item.owner)} מבקש שתגבה`}
            </T>
            {swap ? (
              r.items.map((i) => (
                <View key={i.id} style={{ gap: 4 }}>
                  <T size={13} weight="bold" muted>
                    {i.owner === team.me ? "אתה נותן" : "אתה לוקח"}
                  </T>
                  <ShiftChip date={i.date} slot={i.slot} />
                </View>
              ))
            ) : (
              <ShiftChip date={w.item.date} slot={w.item.slot} />
            )}
            <Row>
              <Button
                title="כן"
                icon="check"
                primary
                style={s.grow}
                disabled={!!busy}
                onPress={() => answer(w, true)}
              />
              <Button
                title="לא"
                icon="x"
                style={s.grow}
                disabled={!!busy}
                onPress={() => answer(w, false)}
              />
            </Row>
          </Card>
        );
      })}

      <Section>הבקשות שלי</Section>
      {requests && !mine.length && <T muted>עוד אין בקשות.</T>}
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
    </Screen>
  );
}
