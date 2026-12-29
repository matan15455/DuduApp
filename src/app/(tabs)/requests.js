// Requests: what waits for my answer, my requests, and new ones.
import React, { useState } from "react";
import { Alert, View } from "react-native";
import { router } from "expo-router";
import { useApp } from "../../state/AppProvider";
import { employeeName } from "../../lib/team";
import { waitingForMe } from "../../lib/requests";
import {
  cancelRequest,
  dismissRequests,
  respondOffer,
  respondSwap,
} from "../../services/team";
import { Button, Card, Row, s, Screen, Section, T } from "../../components/ui";
import { ShiftChip } from "../../components/bits";
import InboxBell from "../../components/InboxBell";
import RequestCard from "../../components/RequestCard";

export default function Requests() {
  const { team, requests, requestAction, notify, now, theme } = useApp();
  const [busy, setBusy] = useState("");
  if (!team) return null;
  const name = (id) => employeeName(team, id);
  const mine = (requests?.mine || []).filter((r) => r.requester === team.me);
  const waiting = waitingForMe(requests?.mine || [], team.me, now);
  // Managers: requests of others waiting for their decision.
  const approvals = team.manager
    ? (requests?.open || []).filter(
        (r) => r.status === "pending" && r.requester !== team.me,
      )
    : [];

  // Finished requests can be cleared from the list; pending ones are
  // cancelled from their screen instead.
  const closed = (r) => r.status !== "pending";
  const clear = (ids, message) =>
    requestAction(() => dismissRequests(ids)).then(
      () => notify(message),
      (e) => Alert.alert("לא נמחק", e.message),
    );
  /** Long press on one of my requests: cancel and remove, or just remove. */
  function menu(r) {
    if (closed(r))
      return Alert.alert("למחוק מהרשימה?", "", [
        { text: "ביטול", style: "cancel" },
        {
          text: "מחק",
          style: "destructive",
          onPress: () => clear([r.id], "נמחק מהרשימה"),
        },
      ]);
    Alert.alert(
      "לבטל ולמחוק את הבקשה?",
      "מי שהתבקש לגבות או להחליף יקבל הודעה שהבקשה בוטלה.",
      [
        { text: "לא", style: "cancel" },
        {
          text: "בטל ומחק",
          style: "destructive",
          onPress: () =>
            requestAction(async () => {
              await cancelRequest(r.id);
              await dismissRequests([r.id]);
            }).then(
              () => notify("הבקשה בוטלה ונמחקה"),
              (e) => Alert.alert("לא בוטל", e.message),
            ),
        },
      ],
    );
  }
  async function answer(w, accept) {
    setBusy(w.request.id);
    try {
      await requestAction(() =>
        w.partner
          ? respondSwap(w.request.id, accept)
          : respondOffer(w.offer.id, accept),
      );
      notify(accept ? "תודה! נשלח למנהלי הסידור" : "התשובה נשלחה");
    } catch (e) {
      Alert.alert("לא נשלח", e.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <Screen title="בקשות" action={<InboxBell />}>
      {requests && !waiting.length && !approvals.length && !mine.length && (
        <T muted>
          אין בקשות. בקשת היעדרות או החלפה נשלחת מהלוח האישי: לוחצים על יום.
        </T>
      )}

      {waiting.length > 0 && <Section>מחכה לתשובה שלך</Section>}
      {waiting.map((w) => {
        const r = w.request;
        const swap = w.partner;
        return (
          <Card
            key={w.offer?.id || w.request.id}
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

      {approvals.length > 0 && <Section>ממתין לאישור שלך</Section>}
      {approvals.map((r) => (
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

      {mine.length > 0 && (
        <Row>
          <View style={s.grow}>
            <Section>הבקשות שלי</Section>
          </View>
          {mine.some(closed) && (
            <Button
              title="נקה בקשות שהסתיימו"
              icon="trash-2"
              onPress={() =>
                clear(
                  mine.filter(closed).map((r) => r.id),
                  "הבקשות שהסתיימו נוקו",
                )
              }
            />
          )}
        </Row>
      )}
      {mine.length > 0 && (
        <T size={12} muted>
          לחיצה ארוכה על בקשה: ביטול או מחיקה
        </T>
      )}
      {mine.map((r) => (
        <RequestCard
          key={r.id}
          team={team}
          request={r}
          onDelete={closed(r) ? () => clear([r.id], "נמחק מהרשימה") : undefined}
          onLongPress={() => menu(r)}
          onPress={() =>
            router.push({ pathname: "/request", params: { id: r.id } })
          }
        />
      ))}
    </Screen>
  );
}
