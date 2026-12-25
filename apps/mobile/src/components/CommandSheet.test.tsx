// The sheet an ack's text opens in (/session, /help): its heading and Close at each text size. What
// opens it, and what it shows, is in PromptLine.deskCommands.test.tsx.
import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import { LARGEST_TEXT, setTextScale } from "../testing/ui";
import { CommandSheet } from "./CommandSheet";

const head = () => StyleSheet.flatten(screen.getByText("Session").parent!.props.style) as Record<string, unknown>;

describe("the command sheet's head", () => {
  it("at the default size: the heading, and Close at the far end of its line", async () => {
    await render(<CommandSheet title="Session" text="id a1b2c3" onClose={() => undefined} />);
    expect(head()).toMatchObject({ flexDirection: "row", justifyContent: "space-between" });
  });

  it("at a large text size: Close under the heading, where the two no longer fit side by side", async () => {
    const onClose = jest.fn();
    await render(<CommandSheet title="Session" text="id a1b2c3" onClose={onClose} />);
    await setTextScale(LARGEST_TEXT);
    // Only the simulator proves Close is whole on the screen; this pins the column it is in.
    expect(head()).toMatchObject({ flexDirection: "column", alignItems: "flex-start" });
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
