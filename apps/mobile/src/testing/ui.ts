// What a test does to a rendered screen. Not imported by the app.
import { act } from "@testing-library/react-native";
import { Dimensions, KeyboardAvoidingView, type KeyboardAvoidingViewProps } from "react-native";

/** Lets effects and promise chains run inside `act`, and moves fake time forward by `ms` (after
 * `jest.useFakeTimers()`). `flush(0)` moves no time, so it also works on real timers. */
export const flush = (ms = 60): Promise<void> =>
  act(async () => {
    if (ms > 0) jest.advanceTimersByTime(ms);
  });

/** The `behavior` of the last KeyboardAvoidingView drawn while `draw` ran. A test renderer's tree
 * holds only host views, so it is read off the component's render. Throws if none was drawn. */
export async function keyboardBehavior(draw: () => Promise<unknown>): Promise<KeyboardAvoidingViewProps["behavior"]> {
  const render = jest.spyOn(KeyboardAvoidingView.prototype, "render");
  try {
    await draw();
    const last = render.mock.contexts.at(-1);
    if (last === undefined) throw new Error("No KeyboardAvoidingView was drawn");
    return last.props.behavior;
  } finally {
    render.mockRestore();
  }
}

/** iOS's largest accessibility text size (AX5), as the system's font scale. */
export const LARGEST_TEXT = 3.571;

/** The system's text size, as React Native reports it: `scale` times the default (1, which every
 * test starts at; iOS's sizes run from 0.823 to 3.571). Inside `act`: what reads it draws again. */
export function setTextScale(scale: number): Promise<void> {
  return act(async () => {
    const { window, screen } = { window: Dimensions.get("window"), screen: Dimensions.get("screen") };
    Dimensions.set({ window: { ...window, fontScale: scale }, screen: { ...screen, fontScale: scale } });
  });
}

/** Whether a control is marked disabled, as a screen reader hears it. */
export const disabled = (node: { props: { accessibilityState?: { disabled?: boolean }; "aria-disabled"?: boolean } }): boolean =>
  node.props.accessibilityState?.disabled === true || node.props["aria-disabled"] === true;
