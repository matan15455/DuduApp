import { HStack, Image, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  background,
  clipShape,
  containerBackground,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  minimumScaleFactor,
  padding,
  widgetAccentedRenderingMode,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget } from "expo-widgets";

// Who is on shift now and who is next, from the official team schedule.
const TeamWidget = (props, environment) => {
  "widget";
  const dark =
    props.theme === "dark" ||
    (props.theme === "system" && environment.colorScheme === "dark");
  const ink = dark ? "#F2F0EC" : "#1B1A17",
    bg = dark ? "#1E2127" : "#FAF8F4",
    danger = dark ? "#FF6B6B" : "#C62828";
  const fullColor =
    !environment.widgetRenderingMode ||
    environment.widgetRenderingMode === "fullColor";
  if (props.expired || !props.now)
    return (
      <VStack
        modifiers={[
          containerBackground(bg, "widget"),
          widgetURL("duduapp:///team"),
        ]}
      >
        <Text modifiers={[foregroundStyle(ink)]}>
          פתח את משמרות לרענון הצוות
        </Text>
      </VStack>
    );

  const block = (g, title, big) => (
    <VStack
      alignment="trailing"
      spacing={3}
      modifiers={[
        frame({
          maxWidth: Infinity,
          maxHeight: Infinity,
          alignment: "topTrailing",
        }),
        padding({ all: 8 }),
        background(fullColor ? g.fill : "clear"),
        clipShape("roundedRectangle", 12),
      ]}
    >
      <HStack spacing={5}>
        <Text
          modifiers={[
            font({ size: 11, weight: "semibold" }),
            foregroundStyle(fullColor ? g.ink : ink),
            lineLimit(1),
          ]}
        >
          {title}
        </Text>
        <Image
          systemName={g.symbol}
          modifiers={[
            font({ size: 13 }),
            foregroundStyle(fullColor ? g.ink : g.fill),
            widgetAccentedRenderingMode("fullColor"),
          ]}
        />
      </HStack>
      <Text
        modifiers={[
          font({ size: big ? 20 : 17, weight: "bold" }),
          foregroundStyle(fullColor ? g.ink : ink),
          lineLimit(1),
          minimumScaleFactor(0.7),
        ]}
      >
        {g.label}
      </Text>
      <Text
        modifiers={[
          font({ size: big ? 16 : 14, weight: "semibold" }),
          foregroundStyle(g.gap ? danger : fullColor ? g.ink : ink),
          lineLimit(2),
          minimumScaleFactor(0.7),
        ]}
      >
        {g.names}
      </Text>
      <Spacer />
      <Text
        modifiers={[
          font({ size: 11 }),
          foregroundStyle(fullColor ? g.ink : ink),
          lineLimit(1),
          minimumScaleFactor(0.8),
        ]}
      >
        {g.when}
      </Text>
    </VStack>
  );

  const current = props.now[0];
  if (environment.widgetFamily === "systemSmall")
    return (
      <VStack
        modifiers={[
          containerBackground(current?.fill || bg, "widget"),
          widgetURL("duduapp:///team"),
        ]}
      >
        {current
          ? block(current, "עכשיו", true)
          : props.next
            ? block(props.next, "הבאה", true)
            : null}
      </VStack>
    );
  return (
    <HStack
      spacing={6}
      modifiers={[
        containerBackground(bg, "widget"),
        widgetURL("duduapp:///team"),
      ]}
    >
      {props.next ? block(props.next, "הבאה", false) : <Spacer />}
      {current ? (
        block(current, "עכשיו", false)
      ) : (
        <Text modifiers={[foregroundStyle(ink)]}>אין משמרת פעילה</Text>
      )}
    </HStack>
  );
};
export default createWidget("TeamWidget", TeamWidget);
