// One request: its shifts and backups, and the actions each person has.
import React, { useState } from "react";
import { Alert, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { employeeName } from "../lib/team";
import { canApprove, requestTitle } from "../lib/requests";
import {
  approveRequest,
  cancelRequest,
  offerBackup,
  rejectRequest,
  respondOffer,
  respondSwap,
} from "../services/team";
import { Button, Card, Row, s, Screen, Section, T } from "../components/ui";
import { StatusChip } from "../components/RequestCard";
import { NameChip, Pill, ShiftChip } from "../components/bits";

const OFFER = {
  pending: ["ממתין", "wait"],
  accepted: ["הסכים", "ok"],
  declined: ["סירב", "bad"],
  cancelled: ["לא נדרש", "done"],
  expired: ["פג תוקף", "done"],
};

export default function Request() {
  const params = useLocalSearchParams();
  const { team, requests, theme, now, requestAction, notify } = useApp();
  const [picking, setPicking] = useState(""); // item id choosing backups
  const [chosen, setChosen] = useState([]);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (!team) return null;
  const id = String(params.id);
  const r = [...(requests?.mine || []), ...(requests?.open || [])].find(
    (x) => x.id === id,
  );
  const close = <Button title="סגור" onPress={() => router.back()} />;
  if (!r)
    return (
      <Screen title="בקשה" action={close}>
        <T muted>{requests ? "הבקשה לא נמצאה." : "טוען…"}</T>
      </Screen>
    );
  const me = team.me;
  const name = (x) => employeeName(team, x);
  const manager = team.manager;
  const mine = r.requester === me;
  const open =
    r.status === "pending" || (r.kind === "report" && r.status === "approved");

  async function act(action, message, after) {
    setBusy(true);
    try {
      await requestAction(action);
      notify(message);
      after?.();
    } catch (e) {
      Alert.alert("הפעולה לא בוצעה", e.message);
    } finally {
      setBusy(false);
    }
  }

  // Just the names: everyone except the requester and those already asked.
  const candidatesFor = (item) => {
    const asked = new Set(item.offers.map((o) => o.candidate));
    return team.employees.filter(
      (e) =>
        e.active !== false &&
        e.id !== r.requester &&
        e.id !== item.owner &&
        !asked.has(e.id),
    );
  };
  const canOffer =
    open &&
    (manager || (mine && r.kind === "absence")) &&
    r.kind !== "swap" &&
    r.kind !== "giveaway" &&
    r.kind !== "cancel";

  return (
    <Screen title={requestTitle(team, r)} action={close}>
      <Card style={{ gap: 6 }}>
        <Row>
          <T weight="bold" style={s.grow}>
            {mine ? "הבקשה שלך" : `של ${name(r.requester)}`}
          </T>
          <StatusChip team={team} request={r} />
        </Row>
        {!!r.note && <T>“{r.note}”</T>}
        {!!r.decisionNote && (
          <T muted>
            {name(r.decidedBy)}: {r.decisionNote}
          </T>
        )}
        {r.selfApproved && <T muted>אושר על ידי המבקש עצמו</T>}
      </Card>

      {r.partner === me &&
        r.status === "pending" &&
        r.partnerStatus === "pending" && (
          <Card style={{ gap: 8, borderColor: theme.accent, borderWidth: 2 }}>
            <T weight="heavy">
              {name(r.requester)} מבקש
              {r.kind === "swap" ? " להחליף איתך" : " שתיקח משמרת"}. מסכים?
            </T>
            <Row>
              <Button
                title="כן"
                icon="check"
                primary
                style={s.grow}
                disabled={busy}
                onPress={() =>
                  act(() => respondSwap(r.id, true), "תודה! נשלח למנהלי הסידור")
                }
              />
              <Button
                title="לא"
                icon="x"
                style={s.grow}
                disabled={busy}
                onPress={() =>
                  act(() => respondSwap(r.id, false), "התשובה נשלחה")
                }
              />
            </Row>
          </Card>
        )}
      <Section>משמרות</Section>
      {r.items.map((item) => {
        const accepted = item.offers.find((o) => o.status === "accepted");
        const myOffer = item.offers.find(
          (o) =>
            o.candidate === me &&
            o.status === "pending" &&
            new Date(o.expiresAt) > now,
        );
        return (
          <Card key={item.id} style={{ gap: 8 }}>
            <ShiftChip date={item.date} slot={item.slot} />
            {item.owner !== r.requester && (
              <T size={13} muted>
                המשמרת של {name(item.owner)}
              </T>
            )}
            {item.offers.map((o) => (
              <Row key={o.id}>
                <Feather name="user" size={15} color={theme.muted} />
                <T weight="bold" style={s.grow}>
                  {name(o.candidate)}
                </T>
                <Pill text={OFFER[o.status][0]} tone={OFFER[o.status][1]} />
              </Row>
            ))}
            {myOffer && r.partner !== me && (
              <Row>
                <Button
                  title="כן"
                  icon="check"
                  primary
                  style={s.grow}
                  disabled={busy}
                  onPress={() =>
                    act(
                      () => respondOffer(myOffer.id, true),
                      "תודה! מנהלי הסידור עודכנו",
                    )
                  }
                />
                <Button
                  title="לא"
                  icon="x"
                  style={s.grow}
                  disabled={busy}
                  onPress={() =>
                    act(() => respondOffer(myOffer.id, false), "התשובה נשלחה")
                  }
                />
              </Row>
            )}
            {canOffer &&
              item.needsCover &&
              !accepted &&
              picking !== item.id && (
                <Button
                  title="בקש גיבוי"
                  icon="user-plus"
                  onPress={() => {
                    setPicking(item.id);
                    setChosen([]);
                  }}
                />
              )}
            {picking === item.id && (
              <View style={{ gap: 8 }}>
                <T size={13} muted>
                  למי לשלוח? אפשר לבחור כמה. הראשון שיסכים יגבה.
                </T>
                <View style={[s.wrap, { justifyContent: "flex-start" }]}>
                  {candidatesFor(item).map((e) => (
                    <NameChip
                      key={e.id}
                      compact
                      team={team}
                      id={e.id}
                      name={e.name}
                      selected={chosen.includes(e.id)}
                      onPress={() =>
                        setChosen((list) =>
                          list.includes(e.id)
                            ? list.filter((x) => x !== e.id)
                            : [...list, e.id],
                        )
                      }
                    />
                  ))}
                </View>
                <Row>
                  <Button
                    title="שלח"
                    icon="send"
                    primary
                    style={s.grow}
                    disabled={busy || !chosen.length}
                    onPress={() =>
                      act(
                        () => offerBackup(item.id, chosen),
                        "הבקשה נשלחה",
                        () => setPicking(""),
                      )
                    }
                  />
                  <Button title="ביטול" onPress={() => setPicking("")} />
                </Row>
              </View>
            )}
          </Card>
        );
      })}

      {manager && r.status === "pending" && r.kind !== "report" && (
        <>
          <Section>החלטה</Section>
          {!canApprove(r) && (
            <Pill
              text={
                r.kind === "absence" ? "מחכה שמגבה יסכים" : "מחכה לעובד השני"
              }
              tone="wait"
            />
          )}
          <Button
            title={mine ? "אשר בעצמי" : "אשר ופרסם"}
            primary
            disabled={busy || !canApprove(r)}
            onPress={() => {
              const go = () =>
                act(
                  () => approveRequest(r.id, mine),
                  "אושר ופורסם",
                  () => router.back(),
                );
              if (!mine) return go();
              Alert.alert(
                "לאשר בקשה של עצמך?",
                "בדרך כלל מנהל הסידור השני מאשר. האישור יסומן ככזה והוא יקבל הודעה.",
                [
                  { text: "ביטול", style: "cancel" },
                  { text: "אשר", onPress: go },
                ],
              );
            }}
          />
          {!rejecting ? (
            <Button
              title="דחה"
              disabled={busy}
              onPress={() => setRejecting(true)}
            />
          ) : (
            <Card>
              <TextInput
                accessibilityLabel="סיבת הדחייה"
                value={note}
                onChangeText={setNote}
                maxLength={300}
                placeholder="סיבה (תישלח לעובד)"
                placeholderTextColor={theme.muted}
                style={{
                  padding: 12,
                  backgroundColor: theme.soft,
                  borderRadius: 12,
                  color: theme.ink,
                  fontFamily: "Assistant_400Regular",
                  fontSize: 17,
                  textAlign: "right",
                  writingDirection: "rtl",
                }}
              />
              <Button
                title="דחה את הבקשה"
                disabled={busy}
                onPress={() =>
                  act(
                    () => rejectRequest(r.id, note),
                    "הבקשה נדחתה",
                    () => router.back(),
                  )
                }
              />
            </Card>
          )}
        </>
      )}

      {mine && r.status === "pending" && r.kind !== "cancel" && (
        <Button
          title="בטל את הבקשה"
          disabled={busy}
          onPress={() =>
            Alert.alert("לבטל את הבקשה?", "מי שהתבקש לגבות יקבל הודעה.", [
              { text: "לא", style: "cancel" },
              {
                text: "בטל",
                style: "destructive",
                onPress: () =>
                  act(
                    () => cancelRequest(r.id),
                    "הבקשה בוטלה",
                    () => router.back(),
                  ),
              },
            ])
          }
        />
      )}
      {mine &&
        r.status === "approved" &&
        ["absence", "swap", "giveaway"].includes(r.kind) && (
          <Button
            title="בקש לבטל"
            disabled={busy}
            onPress={() =>
              act(() => cancelRequest(r.id), "בקשת הביטול נשלחה למנהלי הסידור")
            }
          />
        )}
    </Screen>
  );
}
