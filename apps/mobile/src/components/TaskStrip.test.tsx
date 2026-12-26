// The Task strip on its own: how much of NOW it draws at each text size, and what a screen reader
// hears of it folded. Its goal, queue and folding are in session.transcript.test.tsx.
import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import { FIRST_WAITING } from "../firstPrompt";
import { LARGEST_TEXT, setTextScale } from "../testing/ui";
import { TaskStrip } from "./TaskStrip";

const noop = () => undefined;
const strip = (open: boolean) => <TaskStrip state={null} now={FIRST_WAITING} goal={null} open={open} onOpen={noop} />;
const toggle = () => screen.getByRole("button", { name: /^Task/ });

describe("the Task strip's NOW line", () => {
  it("at the default size: one line folded, two unfolded", async () => {
    await render(strip(false));
    expect(screen.getByText(FIRST_WAITING).props.numberOfLines).toBe(1);
    await render(strip(true));
    expect(screen.getByText(FIRST_WAITING).props.numberOfLines).toBe(2);
  });

  it("at a large text size: one line folded, in a row that grows, and whole unfolded", async () => {
    await render(strip(false));
    await setTextScale(LARGEST_TEXT);
    // Folded it sits over every session: more lines took the room the approval and the key bar
    // need with the keyboard up. Unfolding it shows NOW whole.
    expect(screen.getByText(FIRST_WAITING).props.numberOfLines).toBe(1);
    const row = StyleSheet.flatten(toggle().props.style) as { height?: unknown; minHeight?: unknown };
    expect(row.height).toBeUndefined();
    expect(row.minHeight).toBe(44);
    await render(strip(true));
    expect(screen.getByText(FIRST_WAITING).props.numberOfLines).toBeUndefined();
  });

  it("folded, a screen reader hears NOW as the button's value, under its label", async () => {
    await render(strip(false));
    expect(toggle().props.accessibilityLabel).toBe("Task, show details");
    expect(toggle().props.accessibilityValue).toEqual({ text: FIRST_WAITING });
  });
});

describe("the Task strip unfolded on a short screen", () => {
  const look = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as { [k: string]: unknown };

  it("at a large text size gives way down to its head, and its body scrolls", async () => {
    await render(strip(true));
    await setTextScale(LARGEST_TEXT);
    // Unfolded at the largest size it was 507 pt and pushed the key bar off the screen.
    await fireEvent(toggle(), "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 370, height: 57 } } });
    expect(look(screen.getByTestId("task-strip"))).toMatchObject({ flexShrink: 1, minHeight: 57 + StyleSheet.hairlineWidth });
    const body = screen.getByTestId("task-body");
    expect(look(body)).toMatchObject({ flexGrow: 0, flexShrink: 1 });
    expect(screen.getByText(FIRST_WAITING).props.numberOfLines).toBeUndefined();
  });

  it("at the default size, and folded, is as tall as it is", async () => {
    await render(strip(true));
    expect(look(screen.getByTestId("task-strip")).flexShrink ?? 0).toBe(0);
    expect(screen.queryByTestId("task-body")).toBeNull();
    await render(strip(false));
    await setTextScale(LARGEST_TEXT);
    expect(look(screen.getByTestId("task-strip")).flexShrink ?? 0).toBe(0);
  });
});
