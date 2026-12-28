// Manager home: the draft, requests waiting, and the tools.
import React from "react";
import { Pressable, View } from "react-native";
import { router } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useApp } from "../../state/AppProvider";
import { META } from "../../lib/schedule";
import { Row, s, Screen, Section, T } from "../../components/ui";
import { Tile } from "../../components/bits";
import InboxBell from "../../components/InboxBell";
import RequestCard from "../../components/RequestCard";

export default function Manage() {
  const { team, draft, requests } = useApp();
  if (!team?.manager) return null;
  const pending = (requests?.open || []).filter((r) => r.status === "pending");
  const items = draft?.ops || [];
  return (
    <Screen title="ניהול" action={<InboxBell />}>
      <Pressable
        onPress={() => router.push("/draft")}
        accessibilityRole="button"
      >
        <Row
          style={{
            padding: 18,
            borderRadius: 22,
            backgroundColor: items.length
              ? META.morning.vividBg
              : META.off.vividBg,
          }}
        >
          <Feather
            name={items.length ? "edit-3" : "check-circle"}
            size={26}
            color={items.length ? META.morning.vividInk : META.off.vividInk}
          />
          <View style={s.grow}>
            <T
              size={18}
              weight="heavy"
              style={{
                color: items.length ? META.morning.vividInk : META.off.vividInk,
              }}
            >
              {items.length
                ? `${items.length} שינויים בטיוטה`
                : "אין שינויים בטיוטה"}
            </T>
            {items.length > 0 && (
              <T style={{ color: META.morning.vividInk }}>
                לחץ כדי לבדוק ולפרסם
              </T>
            )}
          </View>
        </Row>
      </Pressable>

      {pending.length > 0 && <Section>בקשות ({pending.length})</Section>}
      {pending.map((r) => (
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

      <Section>כלים</Section>
      <Row style={{ gap: 12 }}>
        <Tile
          title="לוח הצוות"
          icon="grid"
          color={META.night.vividBg}
          ink={META.night.vividInk}
          onPress={() => router.navigate("/team")}
        />
        <Tile
          title="ייבוא מ־Excel"
          icon="upload"
          color={META.special.vividBg}
          ink={META.special.vividInk}
          onPress={() => router.push("/team-import")}
        />
      </Row>
      <Row style={{ gap: 12 }}>
        <Tile
          title="עובדים"
          icon="users"
          color={META.afternoon.vividBg}
          ink={META.afternoon.vividInk}
          onPress={() => router.push("/employees")}
        />
        <Tile
          title="היסטוריה"
          icon="clock"
          color={META.morning.vividBg}
          ink={META.morning.vividInk}
          onPress={() => router.push("/history")}
        />
      </Row>
    </Screen>
  );
}
