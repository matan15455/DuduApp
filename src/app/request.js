// One request: its shifts and backups, and the actions each person has.
import React, { useState } from "react";
import { Alert, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../state/AppProvider";
import { DOW, META, parse, shortDate } from "../lib/schedule";
import { backupCandidates, employeeName, positions } from "../lib/team";
import { applyOps } from "../lib/ops";
import { canApprove, requestTitle } from "../lib/requests";
import {
  approveRequest,
  cancelRequest,
  offerBackup,
  rejectRequest,
  respondOffer,
} from "../services/team";
import { Button, Card, Row, s, Screen, Section, T } from "../components/ui";
import { StatusChip } from "../components/RequestCard";

const OFFER = {
  pending: ["ממתין לתשובה", "clock"],
  accepted: ["הסכים", "check-circle"],
  declined: ["סירב", "x-circle"],
  cancelled: ["לא נדרש", "minus-circle"],
  expired: ["פג תוקף", "clock"],
};
const KIND = { free: "פנוי", double: "כפולה", shortRest: "מנוחה קצרה" };

export default function Request() {
  const params = useLocalSearchParams();
  const { team, draft, requests, theme, now, requestAction, notify } = useApp();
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
  const line = (i) =>
    `${DOW[parse(i.date).getDay()]} ${shortDate(i.date)} · ${META[i.slot].label}`;
  const manager = team.manager;
  const mine = r.requester === me;
  const open =
    r.status === "pending" || (r.kind === "report" && r.status === "approved");
  // Managers plan backups on top of the draft too.
  const planned = applyOps(
    team,
    (draft?.ops || []).map((d) => d.op),
  );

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

  const candidatesFor = (item) => {
    const p = positions(planned, item.date).find(
      (x) => x.slot === item.slot && x.owner === item.owner,
    );
    if (!p) return [];
    const asked = new Set(item.offers.map((o) => o.candidate));
    return backupCandidates(planned, { ...p, filledBy: null }).filter(
      (c) =>
        c.kind !== "unavailable" &&
        c.employee.id !== r.requester &&
        !asked.has(c.employee.id),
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
            <Row>
              <Feather
                name={META[item.slot].icon}
                size={16}
                color={theme.accent}
              />
              <T weight="bold" style={s.grow}>
                {line(item)}
              </T>
              {item.owner !== r.requester && (
                <T size={13} muted>
                  של {name(item.owner)}
                </T>
              )}
            </Row>
            {!item.needsCover && (
              <T size={13} muted>
                לא נדרש מגבה
              </T>
            )}
            {item.offers.map((o) => (
              <Row key={o.id}>
                <Feather
                  name={OFFER[o.status][1]}
                  size={15}
                  color={o.status === "accepted" ? theme.accent : theme.muted}
                />
                <T style={s.grow}>{name(o.candidate)}</T>
                <T size={13} muted>
                  {OFFER[o.status][0]}
                </T>
              </Row>
            ))}
            {item.needsCover && !accepted && !item.offers.length && (
              <T size={13} style={{ color: theme.danger }}>
                עדיין אין מגבה
              </T>
            )}
            {myOffer && (
              <Row>
                <Button
                  title="אני יכול"
                  primary
                  style={s.grow}
                  disabled={busy}
                  onPress={() =>
                    act(
                      () => respondOffer(myOffer.id, true),
                      "תודה! האחראים עודכנו",
                    )
                  }
                />
                <Button
                  title="לא יכול"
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
                {candidatesFor(item).map((c) => (
                  <Button
                    key={c.employee.id}
                    title={`${c.employee.name} · ${KIND[c.kind]}${c.recentBackups ? ` · ${c.recentBackups} גיבויים לאחרונה` : ""}`}
                    selected={chosen.includes(c.employee.id)}
                    onPress={() =>
                      setChosen((list) =>
                        list.includes(c.employee.id)
                          ? list.filter((x) => x !== c.employee.id)
                          : [...list, c.employee.id],
                      )
                    }
                  />
                ))}
                {!candidatesFor(item).length && (
                  <T muted>אין עובדים פנויים למשמרת הזו.</T>
                )}
                <Row>
                  <Button
                    title={chosen.length > 1 ? `שלח ל־${chosen.length}` : "שלח"}
                    primary
                    style={s.grow}
                    disabled={busy || !chosen.length}
                    onPress={() =>
                      act(
                        () => offerBackup(item.id, chosen),
                        "הבקשה נשלחה. הראשון שיסכים יגבה",
                        () => setPicking(""),
                      )
                    }
                  />
                  <Button
                    title="לכל הפנויים"
                    style={s.grow}
                    disabled={busy || !candidatesFor(item).length}
                    onPress={() =>
                      act(
                        () =>
                          offerBackup(
                            item.id,
                            candidatesFor(item).map((c) => c.employee.id),
                          ),
                        "נשלח לכל הפנויים",
                        () => setPicking(""),
                      )
                    }
                  />
                </Row>
                <Button title="ביטול" onPress={() => setPicking("")} />
              </View>
            )}
          </Card>
        );
      })}

      {manager && r.status === "pending" && r.kind !== "report" && (
        <>
          <Section>החלטה</Section>
          {!canApprove(r) && (
            <T size={14} muted>
              {r.kind === "absence"
                ? "אפשר לאשר אחרי שלכל משמרת יש מגבה שהסכים."
                : "ממתין להסכמת העובד השני."}
            </T>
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
                "בדרך כלל האחראי השני מאשר. האישור יסומן ככזה והאחראי השני יקבל הודעה.",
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
              act(() => cancelRequest(r.id), "בקשת הביטול נשלחה לאחראים")
            }
          />
        )}
    </Screen>
  );
}
