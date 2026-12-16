// What a test does to a rendered screen. Not imported by the app.
import { act } from "@testing-library/react-native";

/** Lets effects and promise chains run inside `act`, and moves fake time forward by `ms` (after
 * `jest.useFakeTimers()`). `flush(0)` moves no time, so it also works on real timers. */
export const flush = (ms = 60): Promise<void> =>
  act(async () => {
    if (ms > 0) jest.advanceTimersByTime(ms);
  });

/** Whether a control is marked disabled, as a screen reader hears it. */
export const disabled = (node: { props: { accessibilityState?: { disabled?: boolean }; "aria-disabled"?: boolean } }): boolean =>
  node.props.accessibilityState?.disabled === true || node.props["aria-disabled"] === true;
