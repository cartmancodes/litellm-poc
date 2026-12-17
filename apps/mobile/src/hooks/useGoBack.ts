import { useRouter } from "expo-router";
import { useCallback } from "react";

/** Goes back from the screen showing: to the one behind it when there is one, else to the Inbox
 * (a screen opened from a link or a notification has none). The same function while the router is. */
export function useGoBack(): () => void {
  const router = useRouter();
  return useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, [router]);
}
