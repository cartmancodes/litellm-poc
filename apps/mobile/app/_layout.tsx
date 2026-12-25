import { Stack, usePathname } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useContext, useEffect, useLayoutEffect, useMemo } from "react";
import { AppState, View } from "react-native";

import { LiveActivity, LiveActivityContext, LiveApiContext } from "../src/activity";
import { ApprovalToasts } from "../src/components/ApprovalToasts";
import { Drawer } from "../src/components/Drawer";
import { DrawerHost } from "../src/components/DrawerHost";
import { closeDrawer, drawerScreen, setDrawerEnabled } from "../src/drawer";
import { loadDrafts, saveDrafts } from "../src/drafts";
import { useFleet, useFleetStatus, useOffer } from "../src/fleet";
import { useIncoming } from "../src/incoming";
import { clearDelivered, configureNotifications } from "../src/notifications";
import { loadTextSize } from "../src/textSize";
import { useTheme } from "../src/theme";
import { ToastHost } from "../src/ui";

// The native splash stays up until the app knows whether it is paired; app.json paints it in the
// theme's colours, so there is no flash between it and the first screen.
SplashScreen.preventAutoHideAsync().catch(() => undefined);

/** The drawer owns the left edge on the Inbox, a Conversation and Settings, so those screens give
 * up the system's back-swipe (a swipe from the edge, or from anywhere). Their header buttons and
 * Android back still go back. */
const OWN_EDGE = { gestureEnabled: false, fullScreenGestureEnabled: false } as const;

/**
 * The shell. The app's Fleet (`fleet` in src/fleet/hooks.ts) connects to every paired Mac. It is
 * `FleetContext`'s default, and the shell provides no other: only tests do. With no pairing the
 * user can reach only Pair (`Stack.Protected` redirects), and the last Mac revoking the phone sends
 * them back there. Pair stays reachable while paired, to pair another machine (`/pair?add=1`). Put
 * every other screen inside the paired group below.
 */
export default function RootLayout() {
  const theme = useTheme();
  const fleet = useFleet();
  // Two primitives, not the snapshot: a link's state changing does not render the shell.
  const status = useFleetStatus();
  const offer = useOffer();
  const pathname = usePathname();
  // The Live Activity, driven from the same store and Macs as the screens (src/activity.ts).
  const liveApi = useContext(LiveApiContext);
  const live = useMemo(() => new LiveActivity({ api: liveApi, fleet, store: fleet.store }), [liveApi, fleet]);
  useEffect(() => {
    live.start();
    return () => live.stop();
  }, [live]);
  // The drafts saved before this launch, and from now on the store's words for each prompt.
  useEffect(() => void loadDrafts(fleet.store), [fleet]);

  // The drawer belongs to the Inbox, a Conversation and Settings of a paired phone: anywhere else
  // (Pair, New session) it is closed and disabled. A layout effect, so no frame shows it open there.
  const drawerHere = status === "paired" && !offer && drawerScreen(pathname);
  useLayoutEffect(() => {
    setDrawerEnabled(drawerHere);
    return () => setDrawerEnabled(false);
  }, [drawerHere]);
  // Any navigation (a notification tap, a link, a tap on a drawer row) leaves the drawer shut.
  useEffect(() => closeDrawer(), [pathname]);

  useEffect(() => {
    // The sockets and their timers live only while the app is in the foreground. On iOS
    // `inactive` is a pause (a Face ID prompt, the app switcher), not the background. Android never
    // reports `inactive`: a pause there (a permission dialog for notifications or the camera,
    // the PIN screen on Android 8.1 and older) is `background`, which stops the links, and
    // `active` starts them again; a push registration waits up to 8 s for its link to be ready
    // (src/fleet/macLink.ts). A launch that reports no state yet counts as foreground. Back in the
    // app, the notifications in the tray are old news: the screens show the live state.
    const foreground = AppState.currentState !== "background";
    fleet.setForeground(foreground);
    live.setForeground(foreground);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        fleet.setForeground(true);
        live.setForeground(true);
        void clearDelivered();
      } else if (state === "background") {
        fleet.setForeground(false);
        live.setForeground(false);
        // A draft typed just now is written before the app may be closed.
        void saveDrafts();
      }
    });
    void fleet.init();
    void loadTextSize();
    // Nothing shows while the app is open; Android gets its channels.
    void configureNotifications();
    return () => subscription.remove();
  }, [fleet, live]);

  // Notification taps and the Island's Allow, held while the pairings load or the notifications
  // step is up (src/incoming.ts).
  useIncoming(fleet, { status, offer });

  // The splash lifts once the saved pairing is known.
  useEffect(() => {
    if (status !== "loading") SplashScreen.hideAsync().catch(() => undefined);
  }, [status]);

  // The native root view, behind every screen (Android's window, iOS's under a sheet as it
  // slides): app.json paints it dark before JavaScript runs; from here it follows the theme.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(theme.bg).catch(() => undefined);
  }, [theme.bg]);

  if (status === "loading") return <View style={{ flex: 1, backgroundColor: theme.bg }} />;

  const paired = status === "paired";
  return (
    <LiveActivityContext.Provider value={live}>
      <StatusBar style="auto" />
      <DrawerHost>
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: theme.panel },
            headerTintColor: theme.fg,
            headerShadowVisible: false,
            contentStyle: { backgroundColor: theme.bg },
          }}
        >
          <Stack.Protected guard={paired && !offer}>
            <Stack.Screen name="index" options={{ title: "Inbox", headerShown: false, ...OWN_EDGE }} />
            <Stack.Screen name="session/[id]" options={{ title: "Session", headerShown: false, ...OWN_EDGE }} />
            <Stack.Screen name="new" options={{ title: "New session", headerShown: false }} />
            <Stack.Screen name="recent" options={{ title: "Resume a session" }} />
            <Stack.Screen name="settings" options={{ title: "Settings", headerShown: false, ...OWN_EDGE }} />
            <Stack.Screen name="usage" options={{ title: "Usage", headerShown: false }} />
            <Stack.Screen name="changes" options={{ title: "Changes", headerShown: false }} />
          </Stack.Protected>
          {/* Unguarded: the only screen of a phone with no Mac, and how a paired one adds another. */}
          <Stack.Screen name="pair" options={{ title: "Pair", headerShown: false }} />
        </Stack>
      </DrawerHost>
      {paired && !offer ? <ApprovalToasts /> : null}
      {paired && !offer ? <Drawer /> : null}
      {/* Last, so a toast draws over the drawer and its scrim: its action still works there. */}
      <ToastHost />
    </LiveActivityContext.Provider>
  );
}
