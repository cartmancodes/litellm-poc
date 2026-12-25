// A path no screen has (a link the app does not know, `octet://nowhere`, an 8 KB or odd-character
// path) lands on the Inbox, or on Pair for a phone with no Mac (or with the notifications step
// up, which Pair shows), in place of the router's own "Unmatched Route" page and its Sitemap. The
// redirect replaces this route, so back never returns to it.
// The router adds it to the shell's stack outside the paired group, so a phone with no Mac reaches
// it too; its header is hidden here, for the moment before the redirect.
import { Redirect, Stack } from "expo-router";

import { useFleetStatus, useOffer } from "../src/fleet";

export default function NotFound() {
  const status = useFleetStatus();
  const offer = useOffer();
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <Redirect href={status === "paired" && !offer ? "/" : "/pair"} />
    </>
  );
}
