import { linksOf } from "../testing/fakes";
import { sendTo } from "./send";

describe("sendTo", () => {
  const client = () => ({ request: jest.fn(async (body: unknown) => ({ type: "ack", body })) });

  it("sends a body with no session to the Mac named, and one with a session to its Mac, the key stripped", async () => {
    const a = client();
    const b = client();
    const links = linksOf(new Map([["m1", a], ["m2", b]] as never));
    await sendTo(links, "m2", { type: "recent" });
    expect(b.request).toHaveBeenCalledWith({ type: "recent" });
    await sendTo(links, "m2", { type: "prompt", session: "m2/x", text: "hi" });
    expect(b.request).toHaveBeenLastCalledWith({ type: "prompt", session: "x", text: "hi" });
    expect(a.request).not.toHaveBeenCalled();
  });

  it("refuses, unsent, a session of another Mac, and a Mac with no link", async () => {
    const a = client();
    const links = linksOf(new Map([["m1", a]] as never));
    await expect(sendTo(links, "m1", { type: "prompt", session: "m2/x", text: "hi" })).rejects.toMatchObject({ code: "unsent" });
    await expect(sendTo(links, "m9", { type: "recent" })).rejects.toMatchObject({ code: "unsent" });
    expect(a.request).not.toHaveBeenCalled();
  });
});
