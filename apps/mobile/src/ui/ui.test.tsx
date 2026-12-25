import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import { AccessibilityInfo, Platform, StyleSheet, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { CHROME_SCALE, dark, light, radius, scrim, type } from "../theme";
import { LARGEST_TEXT, setTextScale } from "../testing/ui";
import { hideToast, showToast, TOAST_MS, toastStore } from "../toast";
import { CommandSheet } from "../components/CommandSheet";
import { approval, controls, rig } from "../testing/controlsRig";
import { Button, Card, Chip, Label, ScreenHeader, Segmented, Sheet, StatusLine, Strip, ToastHost as BareToastHost } from "./index";

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
/** The host as the app has it: inside the safe area. */
const ToastHost = () => (
  <SafeAreaProvider initialMetrics={METRICS}>
    <BareToastHost />
  </SafeAreaProvider>
);

const style = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
/** The monospace face by its name on this platform: `npm test` runs these tests as iOS and as Android. */
const MONO_FACE = Platform.OS === "ios" ? "Menlo" : "monospace";
/** `it` as iOS, `it.skip` as Android: for what only iOS does. */
const onIOS = Platform.OS === "ios" ? it : it.skip;

beforeEach(() => {
  jest.useFakeTimers();
  hideToast();
});
afterEach(() => {
  hideToast();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("Card", () => {
  it("has a 1 px edge border, a 12 px radius, and its title notched into the top border", async () => {
    await render(
      <Card title="Permission required" testID="card">
        <Text>inside</Text>
      </Card>,
    );
    const card = style(screen.getByTestId("card"));
    expect(card.borderWidth).toBe(1);
    expect(card.borderRadius).toBe(radius.card);
    expect(radius.card).toBe(12);
    expect([dark.edge, light.edge]).toContain(card.borderColor);
    const title = style(screen.getByText("Permission required"));
    // On the border: half a line over the card's top edge and half a line into it, over the
    // card's own background and drawn over its border, so the border looks cut where the title sits.
    // Its middle on the border's inside edge, one point under the card's top.
    expect(title).toMatchObject({ marginTop: -7, marginBottom: -9, zIndex: 1 });
    expect(title.position).toBeUndefined();
    expect(card.paddingTop).toBe(16);
    expect(title.backgroundColor).toBe(card.backgroundColor);
    expect(screen.getByText("inside")).toBeTruthy();
  });

  it("lets its title wrap, and notches it by half its line at any text size", async () => {
    await setTextScale(LARGEST_TEXT);
    await render(
      <Card title="Notify me when" testID="card">
        <Text>inside</Text>
      </Card>,
    );
    const title = screen.getByText("Notify me when");
    // Never cut: at the largest size "Notify me when" is wider than the card.
    expect(title.props.numberOfLines).toBeUndefined();
    const half = (type.label.lineHeight / 2) * LARGEST_TEXT;
    expect(style(title)).toMatchObject({ marginTop: 1 - half, marginBottom: -1 - half });
    // The content starts as far under the title's last line as it does at the default size.
    expect(style(screen.getByTestId("card")).paddingTop).toBeCloseTo(half + 8, 5);
    // What the title rises over the card past its default 8 pt is room the card takes above it, so
    // the title never reaches what is over the card.
    expect(style(title.parent as never).paddingTop).toBeCloseTo(half - 8, 5);
  });

  it("has no notch without a title", async () => {
    await render(
      <Card testID="card">
        <Text>x</Text>
      </Card>,
    );
    expect(screen.queryAllByText(/./)).toHaveLength(1);
  });
});

describe("Label", () => {
  it("is 12 / 16 monospace, upper-case and muted", async () => {
    await render(<Label>Tap to change</Label>);
    const s = style(screen.getByText("Tap to change"));
    expect(s).toMatchObject({ fontSize: 12, lineHeight: 16, fontFamily: MONO_FACE, textTransform: "uppercase" });
    expect([dark.muted, light.muted]).toContain(s.color);
  });
});

describe("type", () => {
  it("body is 14 / 20 and label 12 / 16, both monospace", () => {
    expect(type.body).toMatchObject({ fontSize: 14, lineHeight: 20, fontFamily: MONO_FACE });
    expect(type.label).toMatchObject({ fontSize: 12, lineHeight: 16, fontFamily: MONO_FACE });
  });
});

describe("Segmented", () => {
  const options = [
    { key: "needs", label: "Needs you 2" },
    { key: "running", label: "Running 1" },
    { key: "done", label: "Done" },
  ] as const;

  it("marks the selected option and reports a tap on another", async () => {
    const change = jest.fn();
    await render(<Segmented options={options} value="running" onChange={change} />);
    const running = screen.getByRole("tab", { name: "Running 1" });
    expect(running.props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByRole("tab", { name: "Done" }).props.accessibilityState).toMatchObject({ selected: false });
    expect([dark.selected, light.selected]).toContain(style(running).backgroundColor);
    expect([dark.accent, light.accent]).toContain(style(screen.getByText("Running 1")).color);
    await fireEvent.press(screen.getByRole("tab", { name: "Done" }));
    expect(change).toHaveBeenCalledWith("done");
  });

  it("each option is at least 44 pt high", async () => {
    await render(<Segmented options={options} value="needs" onChange={jest.fn()} />);
    for (const tab of screen.getAllByRole("tab")) expect(Number(style(tab).minHeight)).toBeGreaterThanOrEqual(44);
  });
});

describe("Segmented at a large text size", () => {
  it("lets a label take two lines, and caps how far the system's text size scales it: the tabs cannot grow wider", async () => {
    await render(
      <Segmented
        options={[
          { key: "a", label: "Needs you" },
          { key: "b", label: "accept-edits" },
        ]}
        value="a"
        onChange={jest.fn()}
      />,
    );
    for (const words of ["Needs you", "accept-edits"]) {
      const label = screen.getByText(words);
      expect(label.props.numberOfLines).toBe(2);
      expect(label.props.maxFontSizeMultiplier).toBe(CHROME_SCALE);
      expect(style(label).textAlign).toBe("center");
    }
  });
});

describe("Button", () => {
  it("has a hit area of at least 44 × 44 and a role and a label", async () => {
    const press = jest.fn();
    await render(<Button label="+" accessibilityLabel="New session" onPress={press} />);
    const button = screen.getByRole("button", { name: "New session" });
    expect(Number(style(button).minHeight)).toBeGreaterThanOrEqual(44);
    expect(Number(style(button).minWidth)).toBeGreaterThanOrEqual(44);
    await fireEvent.press(button);
    expect(press).toHaveBeenCalledTimes(1);
  });

  it("does nothing while disabled, and says so", async () => {
    const press = jest.fn();
    await render(<Button label="Allow once" onPress={press} disabled />);
    const button = screen.getByRole("button", { name: "Allow once" });
    expect(button.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(button);
    expect(press).not.toHaveBeenCalled();
  });

  it("an accent button has an accent border and text", async () => {
    await render(<Button label="Allow once" variant="accent" onPress={jest.fn()} />);
    expect([dark.accent, light.accent]).toContain(style(screen.getByRole("button", { name: "Allow once" })).borderColor);
    expect([dark.accent, light.accent]).toContain(style(screen.getByText("Allow once")).color);
  });

  it("a link button has accent text and no outline", async () => {
    await render(<Button label="Enter code instead" variant="link" onPress={jest.fn()} />);
    expect(style(screen.getByRole("button", { name: "Enter code instead" })).borderColor).toBe("transparent");
    expect([dark.accent, light.accent]).toContain(style(screen.getByText("Enter code instead")).color);
  });
});

describe("a Button's label", () => {
  it("wraps, centred, past the button's width: what a tap does is never cut short", async () => {
    await render(<Button label="Enter code instead" onPress={jest.fn()} />);
    const label = screen.getByText("Enter code instead");
    expect(label.props.numberOfLines).toBeUndefined();
    expect(style(label).textAlign).toBe("center");
    expect(label.props.maxFontSizeMultiplier).toBeUndefined();
  });

  it("caps a glyph's scale when asked: a header's ☰ stays inside its 44 pt", async () => {
    await render(<Button label="☰" accessibilityLabel="Menu" variant="bare" maxFontSizeMultiplier={CHROME_SCALE} onPress={jest.fn()} />);
    expect(screen.getByText("☰").props.maxFontSizeMultiplier).toBe(CHROME_SCALE);
  });
});

describe("an outline Button", () => {
  it("is an accent outline, 10 pt round, with room at its sides, and no fill", async () => {
    await render(<Button label="Try again" variant="outline" onPress={jest.fn()} />);
    const button = style(screen.getByRole("button", { name: "Try again" }));
    expect([dark.accent, light.accent]).toContain(button.borderColor);
    expect(button).toMatchObject({ borderWidth: 1, borderRadius: radius.md, paddingHorizontal: 24, minHeight: 44, minWidth: 44 });
    expect(button.backgroundColor).toBeUndefined();
    const text = style(screen.getByText("Try again"));
    expect([dark.accent, light.accent]).toContain(text.color);
    expect(text.fontWeight).toBeUndefined();
  });

  it("presses, and does nothing while disabled", async () => {
    const press = jest.fn();
    await render(<Button label="Try again" variant="outline" disabled onPress={press} />);
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(press).not.toHaveBeenCalled();
  });
});

describe("StatusLine", () => {
  it("is a polite live region with its words as text, in the text colour", async () => {
    await render(<StatusLine text="<b>Could not save</b>" />);
    const words = screen.getByText("<b>Could not save</b>");
    expect(words.parent?.props.accessibilityLiveRegion).toBe("polite");
    expect(style(words)).toMatchObject({ fontSize: 14, lineHeight: 20, fontFamily: MONO_FACE });
    expect([dark.fg, light.fg]).toContain(style(words).color);
  });

  it("on iOS, which has no live regions, announces its words when it appears and when they change; on Android, whose live region speaks them, announces nothing", async () => {
    const ios = Platform.OS === "ios";
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    announce.mockClear();
    const view = await render(<StatusLine text="Could not save" />);
    expect(announce.mock.calls).toEqual(ios ? [["Could not save"]] : []);
    await view.rerender(<StatusLine text="Could not save" tone="amber" />);
    expect(announce).toHaveBeenCalledTimes(ios ? 1 : 0);
    await view.rerender(<StatusLine text="Could not load" tone="amber" />);
    expect(announce.mock.calls).toEqual(ios ? [["Could not save"], ["Could not load"]] : []);
  });

  it("is muted or amber by its tone, and smaller as a caption", async () => {
    await render(
      <>
        <StatusLine text="quiet" tone="muted" />
        <StatusLine text="warning" tone="amber" />
        <StatusLine text="small" size="caption" />
      </>,
    );
    expect([dark.muted, light.muted]).toContain(style(screen.getByText("quiet")).color);
    expect([dark.amber, light.amber]).toContain(style(screen.getByText("warning")).color);
    expect(style(screen.getByText("small"))).toMatchObject({ fontSize: 12, lineHeight: 16 });
  });

  it("takes the spacing of the screen it is on", async () => {
    await render(<StatusLine text="x" style={{ paddingHorizontal: 20, paddingBottom: 8 }} />);
    expect(style(screen.getByText("x").parent as never)).toMatchObject({ paddingHorizontal: 20, paddingBottom: 8 });
  });

  it("has no button without an action; with one, an outline that runs it and says it", async () => {
    await render(<StatusLine text="Could not load" />);
    expect(screen.queryByRole("button")).toBeNull();
    const again = jest.fn();
    await render(<StatusLine text="Could not load" action={{ label: "Try again", onPress: again }} />);
    const button = screen.getByRole("button", { name: "Try again" });
    expect([dark.accent, light.accent]).toContain(style(button).borderColor);
    expect(button.parent?.props.accessibilityLiveRegion).toBe("polite");
    await fireEvent.press(button);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("keeps a disabled action at full strength: the screen it is on greys it", async () => {
    const again = jest.fn();
    await render(<StatusLine text="Could not load" action={{ label: "Try again", onPress: again, disabled: true }} />);
    const button = screen.getByRole("button", { name: "Try again" });
    expect(button.props.accessibilityState).toMatchObject({ disabled: true });
    expect(style(button).opacity).toBe(1);
    await fireEvent.press(button);
    expect(again).not.toHaveBeenCalled();
  });
});

describe("Strip", () => {
  it("is a muted line on a panel with a hairline edge, said as one thing", async () => {
    await render(<Strip tone="muted" label="Can't reach your Mac">Can&apos;t reach your Mac</Strip>);
    const strip = screen.getByLabelText("Can't reach your Mac");
    expect(strip.props.accessible).toBe(true);
    expect(style(strip)).toMatchObject({ paddingVertical: 8, paddingHorizontal: 16, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth });
    expect([dark.panel, light.panel]).toContain(style(strip).backgroundColor);
    expect([dark.edge, light.edge]).toContain(style(strip).borderColor);
    expect([dark.muted, light.muted]).toContain(style(screen.getByText("Can't reach your Mac")).color);
    expect(strip.props.accessibilityRole).toBeUndefined();
    expect(strip.props.accessibilityLiveRegion).toBeUndefined();
  });

  it("is an amber, 1 px outline with bold amber words", async () => {
    await render(<Strip tone="amber" label="Development build">Development build</Strip>);
    const strip = style(screen.getByLabelText("Development build"));
    expect(strip.borderWidth).toBe(1);
    expect([dark.amber, light.amber]).toContain(strip.borderColor);
    const words = style(screen.getByText("Development build"));
    expect([dark.amber, light.amber]).toContain(words.color);
    expect(words.fontWeight).toBe("600");
  });

  it("keeps clear of the screen's sides only when inset, and is an alert when it is one", async () => {
    await render(
      <>
        <Strip tone="muted" label="flush">flush</Strip>
        <Strip tone="muted" label="inset" inset alert>inset</Strip>
      </>,
    );
    expect(style(screen.getByLabelText("flush")).marginHorizontal).toBeUndefined();
    expect(style(screen.getByLabelText("inset"))).toMatchObject({ marginHorizontal: 16, marginBottom: 8 });
    expect(screen.getByLabelText("inset").props).toMatchObject({ accessibilityRole: "alert", accessibilityLiveRegion: "polite" });
    expect(screen.getByLabelText("flush").props.accessibilityLiveRegion).toBeUndefined();
  });
});

describe("ScreenHeader", () => {
  it("on a screen with one behind it: Back, the title as a header with its line under it, and room on the right", async () => {
    const back = jest.fn();
    await render(<ScreenHeader title="Changes" sub="octet · 3 files" left="back" onLeft={back} />);
    expect(screen.getByRole("header", { name: "Changes" })).toBeTruthy();
    const sub = screen.getByText("octet · 3 files");
    expect(sub.props.numberOfLines).toBe(1);
    expect([dark.muted, light.muted]).toContain(style(sub).color);
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Menu" })).toBeNull();
    const bar = style(screen.getByRole("header", { name: "Changes" }).parent?.parent as never);
    // At least 48: the title and its line grow it with the system's text size.
    expect(bar).toMatchObject({ minHeight: 48, flexDirection: "row", alignItems: "center", paddingHorizontal: 8 });
    expect(bar.height).toBeUndefined();
    // The ‹ is chrome: its scale is capped, so it stays inside its 44 pt.
    expect(screen.getByText("‹").props.maxFontSizeMultiplier).toBe(CHROME_SCALE);
  });

  it("on a screen of the drawer: Menu, and no line under the title when it has none", async () => {
    const menu = jest.fn();
    await render(<ScreenHeader title="Settings" left="menu" onLeft={menu} />);
    expect(screen.getByRole("header", { name: "Settings" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Menu" }));
    expect(menu).toHaveBeenCalledTimes(1);
    expect(screen.getByText("☰").props.maxFontSizeMultiplier).toBe(CHROME_SCALE);
    const bar = style(screen.getByRole("header", { name: "Settings" }).parent?.parent as never);
    expect(bar).toMatchObject({ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingBottom: 12 });
    expect(bar.height).toBeUndefined();
  });

  it("draws what it is given on the right in place of the room", async () => {
    await render(<ScreenHeader title="Usage" left="back" onLeft={jest.fn()} right={<Text>more</Text>} />);
    expect(screen.getByText("more")).toBeTruthy();
  });
});

describe("Chip", () => {
  it("is a 44 pt button with its dot and label", async () => {
    const press = jest.fn();
    await render(<Chip label="studio-mac" dot="●" onPress={press} />);
    const chip = screen.getByRole("button", { name: "studio-mac" });
    expect(Number(style(chip).minHeight)).toBeGreaterThanOrEqual(44);
    expect(screen.getByText("●")).toBeTruthy();
    await fireEvent.press(chip);
    expect(press).toHaveBeenCalledTimes(1);
  });
});

describe("a Chip at a large text size", () => {
  it("never cuts its label: the chip shrinks to the row and the label wraps", async () => {
    await render(<Chip label="Shubhojeets-Mac-mini" dot="●" onPress={jest.fn()} />);
    expect(screen.getByText("Shubhojeets-Mac-mini").props.numberOfLines).toBeUndefined();
    expect(style(screen.getByText("Shubhojeets-Mac-mini")).flexShrink).toBe(1);
    expect(style(screen.getByRole("button", { name: "Shubhojeets-Mac-mini" })).flexShrink).toBe(1);
  });
});

describe("Toast", () => {
  it("shows the newest message and hides itself after 3.4 s", async () => {
    await render(<ToastHost />);
    expect(TOAST_MS).toBe(3_400);
    await act(async () => showToast("Write a prompt first."));
    expect(screen.getByText("Write a prompt first.")).toBeTruthy();
    await act(async () => void jest.advanceTimersByTime(3_399));
    expect(screen.getByText("Write a prompt first.")).toBeTruthy();
    await act(async () => void jest.advanceTimersByTime(1));
    expect(screen.queryByText("Write a prompt first.")).toBeNull();
    expect(toastStore.getState().toast).toBeNull();
  });

  it("a new message replaces the old and starts the clock again", async () => {
    await render(<ToastHost />);
    await act(async () => showToast("one"));
    await act(async () => void jest.advanceTimersByTime(3_000));
    await act(async () => showToast("two"));
    expect(screen.queryByText("one")).toBeNull();
    await act(async () => void jest.advanceTimersByTime(3_000));
    expect(screen.getByText("two")).toBeTruthy();
    await act(async () => void jest.advanceTimersByTime(400));
    expect(screen.queryByText("two")).toBeNull();
  });

  it("its action runs once and closes it", async () => {
    const view = jest.fn();
    await render(<ToastHost />);
    await act(async () => showToast("octet needs approval", view, "View"));
    const button = screen.getByRole("button", { name: "View" });
    expect(Number(style(button).minHeight)).toBeGreaterThanOrEqual(44);
    await fireEvent.press(button);
    expect(view).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("octet needs approval")).toBeNull();
  });

  it("sits at the top, under the header: the safe area's top plus 58", async () => {
    await render(<ToastHost />);
    await act(async () => showToast("hello"));
    const wrap = style(screen.getByTestId("toast-wrap"));
    expect(wrap.top).toBe(METRICS.insets.top + 58);
    expect(wrap.bottom).toBeUndefined();
  });

  describe("for a screen reader", () => {
    const os = Platform.OS;
    afterEach(() => {
      Platform.OS = os;
    });

    it("on iOS, announces each toast's words", async () => {
      Platform.OS = "ios";
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      announce.mockClear();
      await render(<ToastHost />);
      await act(async () => showToast("Write a prompt first."));
      expect(announce).toHaveBeenCalledWith("Write a prompt first.");
      await act(async () => showToast("Write a prompt first."));
      expect(announce).toHaveBeenCalledTimes(2);
    });

    it("on Android, leaves it to the live region and announces nothing", async () => {
      Platform.OS = "android";
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      announce.mockClear();
      await render(<ToastHost />);
      await act(async () => showToast("hello"));
      expect(announce).not.toHaveBeenCalled();
      expect(screen.getByTestId("toast").props.accessibilityLiveRegion).toBe("polite");
    });

    it("holds the toast while a screen reader runs, until it is dismissed", async () => {
      jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(true);
      await render(<ToastHost />);
      await act(async () => {});
      await act(async () => showToast("octet needs approval"));
      await act(async () => void jest.advanceTimersByTime(60_000));
      expect(screen.getByText("octet needs approval")).toBeTruthy();
      await act(async () => screen.getByTestId("toast").props.onAccessibilityEscape());
      expect(screen.queryByText("octet needs approval")).toBeNull();
      await act(async () => showToast("again"));
      const text = screen.getByText("again");
      expect(text.props.accessibilityActions).toEqual([{ name: "dismiss", label: "Dismiss" }]);
      await act(async () => text.props.onAccessibilityAction({ nativeEvent: { actionName: "dismiss" } }));
      expect(screen.queryByText("again")).toBeNull();
    });

    it("goes 3.4 s after the screen reader stops", async () => {
      let changed: (on: boolean) => void = () => {};
      jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(true);
      jest.spyOn(AccessibilityInfo, "addEventListener").mockImplementation(((name: string, handler: (on: boolean) => void) => {
        if (name === "screenReaderChanged") changed = handler;
        return { remove: jest.fn() };
      }) as never);
      await render(<ToastHost />);
      await act(async () => {});
      await act(async () => showToast("hello"));
      await act(async () => void jest.advanceTimersByTime(10_000));
      expect(screen.getByText("hello")).toBeTruthy();
      await act(async () => changed(false));
      await act(async () => void jest.advanceTimersByTime(3_399));
      expect(screen.getByText("hello")).toBeTruthy();
      await act(async () => void jest.advanceTimersByTime(1));
      expect(screen.queryByText("hello")).toBeNull();
    });
  });

  it("is a polite live region and draws the text as text", async () => {
    await render(<ToastHost />);
    await act(async () => showToast("<b>x</b> [y](http://evil)"));
    const text = screen.getByText("<b>x</b> [y](http://evil)");
    expect(text).toBeTruthy();
    expect(screen.getByTestId("toast").props.accessibilityLiveRegion).toBe("polite");
  });
});

describe("Sheet", () => {
  it("is modal to a screen reader and closes on its escape", async () => {
    const onClose = jest.fn();
    await render(
      <Sheet testID="s" bodyTestID="s-body" onClose={onClose}>
        <Text>hi</Text>
      </Sheet>,
    );
    const body = screen.getByTestId("s-body");
    expect(body.props.accessibilityViewIsModal).toBe(true);
    await act(async () => body.props.onAccessibilityEscape());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("is a transparent Modal that slides up, and Android's back closes it", async () => {
    const onClose = jest.fn();
    await render(
      <Sheet testID="s" bodyTestID="s-body" onClose={onClose}>
        <Text>hi</Text>
      </Sheet>,
    );
    const modal = screen.getByTestId("s");
    expect(modal.props).toMatchObject({ visible: true, transparent: true, animationType: "slide" });
    await act(async () => modal.props.onRequestClose());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows its children in the body, over a scrim that closes it and is hidden from a screen reader", async () => {
    const onClose = jest.fn();
    await render(
      <Sheet testID="s" bodyTestID="s-body" onClose={onClose}>
        <Text>hi</Text>
      </Sheet>,
    );
    expect(within(screen.getByTestId("s-body")).getByText("hi")).toBeTruthy();
    const scrimTarget = screen.getByTestId("s-scrim", { includeHiddenElements: true });
    expect(scrimTarget.props.accessible).toBe(false);
    await fireEvent.press(scrimTarget);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("draws its scrim as the scrim token and the body as a panel with rounded top corners", async () => {
    await render(
      <Sheet testID="s" bodyTestID="s-body" onClose={jest.fn()}>
        <Text>hi</Text>
      </Sheet>,
    );
    expect(scrim).toEqual({ backgroundColor: dark.bg, opacity: 0.5 });
    const body = style(screen.getByTestId("s-body"));
    expect([dark.panel, light.panel]).toContain(body.backgroundColor);
    expect(body).toMatchObject({ borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingHorizontal: 20 });
  });

  it("scrolls what it holds once that is taller than the screen allows, and a tap in it reaches a button with the keyboard up", async () => {
    await render(
      <Sheet testID="s" bodyTestID="s-body" onClose={jest.fn()}>
        <Text>hi</Text>
        <Text>there</Text>
      </Sheet>,
    );
    expect(style(screen.getByTestId("s-body")).maxHeight).toBe("90%");
    const scroll = screen.getByTestId("s-scroll");
    expect(scroll.props.keyboardShouldPersistTaps).toBe("handled");
    expect(style({ props: { style: scroll.props.contentContainerStyle } }).gap).toBe(12);
    expect(within(scroll).getByText("there")).toBeTruthy();
  });

  // Only iOS lifts a sheet: on Android it has no keyboard behaviour (src/ui/Sheet.tsx).
  onIOS("with keyboard, lifts the sheet over the keyboard", async () => {
    await render(
      <Sheet testID="s" bodyTestID="s-body" keyboard onClose={jest.fn()}>
        <Text>hi</Text>
      </Sheet>,
    );
    // KeyboardAvoidingView is the one that puts a bottom padding on its view, to make room.
    expect(style(screen.getByTestId("s-body").parent as never)).toHaveProperty("paddingBottom");
    await render(
      <Sheet testID="t" bodyTestID="t-body" onClose={jest.fn()}>
        <Text>hi</Text>
      </Sheet>,
    );
    expect(style(screen.getByTestId("t-body").parent as never)).not.toHaveProperty("paddingBottom");
  });
});

// Android scrolls a ScrollView inside another only when the inner one asks to (iOS ignores it). This
// project runs on Android too; the scrolling itself is not run on a device here.
describe("a scroll inside another scroll", () => {
  it("the Permission card's body scrolls inside the card's own scroll", async () => {
    await render(controls(rig().send, { approvals: [approval(7, { command: "npm test" })] }));
    expect(within(screen.getByTestId("permission-scroll")).getByTestId("permission-body").props.nestedScrollEnabled).toBe(true);
  });

  it("a command's text scrolls inside its sheet's own scroll", async () => {
    await render(<CommandSheet title="Session" text="Session s1" onClose={jest.fn()} />);
    expect(within(screen.getByTestId("command-sheet-scroll")).getByTestId("command-sheet-text").props.nestedScrollEnabled).toBe(true);
  });
});
