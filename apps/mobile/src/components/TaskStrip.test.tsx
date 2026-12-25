// The Task strip on its own: how much of NOW it draws at each text size, and what a screen reader
// hears of it folded. Its goal, queue and folding are in session.transcript.test.tsx.
import { render, screen } from "@testing-library/react-native";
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
