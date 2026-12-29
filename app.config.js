// APP_VARIANT=team builds the team app: a separate app on the phone and in
// App Store Connect (own name, bundle id and widget app group), next to the
// original personal app.
const TEAM = {
  name: "משמרות צוות",
  scheme: "duduteam",
  bundleIdentifier: "com.duduapp.team",
};

module.exports = ({ config }) => {
  if (process.env.EXPO_PUBLIC_GEMINI_API_KEY?.trim()) {
    throw new Error(
      "Remove EXPO_PUBLIC_GEMINI_API_KEY from local and EAS environments. Gemini now runs only in the import Worker.",
    );
  }
  const extra = { ...config.extra };
  delete extra.localGeminiApiKey;
  if (process.env.APP_VARIANT !== "team") return { ...config, extra };

  const id = TEAM.bundleIdentifier;
  const ios = extra.eas.build.experimental.ios;
  return {
    ...config,
    name: TEAM.name,
    scheme: TEAM.scheme,
    ios: { ...config.ios, bundleIdentifier: id },
    android: { ...config.android, package: id },
    extra: {
      ...extra,
      eas: {
        ...extra.eas,
        build: {
          ...extra.eas.build,
          experimental: {
            ...extra.eas.build.experimental,
            ios: {
              ...ios,
              // The widget extension and its shared app group follow the
              // app's bundle id.
              appExtensions: ios.appExtensions.map((ext) => ({
                ...ext,
                bundleIdentifier: `${id}.${ext.targetName}`,
                entitlements: {
                  ...ext.entitlements,
                  "com.apple.security.application-groups": [`group.${id}`],
                },
              })),
            },
          },
        },
      },
    },
  };
};
