// A link the app does not know (`octet://nowhere`, an 8 KB path, odd characters) lands on the
// Inbox when paired and on Pair when not, never on the router's own "Unmatched Route" page.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, screen } from "@testing-library/react-native";
import { router } from "expo-router";

import { redirectSystemPath } from "../../app/+native-intent";
import { launch, mount, pairedStorage } from "../testing/screenRig";
import { flush } from "../testing/ui";

const ODD = "/%00%ff/<script>/\u202e/ü/😀";
const LONG = `/${"x".repeat(8_192)}`;

describe("a link the app does not know", () => {
  it.each(["/nowhere", "/nowhere/deeper?a=1", ODD, LONG])("opens the Inbox on a paired phone: %#", async (path) => {
    await pairedStorage();
    await launch(path, {}, []);
    await flush();
    expect(screen.queryByText(/Unmatched Route/)).toBeNull();
    expect(screen.getByTestId("inbox-list")).toBeTruthy();
  });

  it("opens Pair on a phone with no Mac", async () => {
    await AsyncStorage.clear();
    await mount("/nowhere", {});
    await flush();
    expect(screen.queryByText(/Unmatched Route/)).toBeNull();
    expect(screen.getByTestId("scan-frame")).toBeTruthy();
  });

  it("from inside the app too, and back does not return to it", async () => {
    await pairedStorage();
    const rig = await launch("/settings", {}, []);
    await act(async () => router.push("/nowhere" as never));
    await flush();
    expect(screen.queryByText(/Unmatched Route/)).toBeNull();
    expect(screen.getByTestId("inbox-list")).toBeTruthy();
    await act(async () => router.back());
    await flush();
    expect(rig.view.getPathname()).toBe("/settings");
  });

  it("is left to the router by the link rewrite, as the links the app knows are", () => {
    expect(redirectSystemPath({ path: "octet://nowhere", initial: true })).toBe("octet://nowhere");
  });
});
