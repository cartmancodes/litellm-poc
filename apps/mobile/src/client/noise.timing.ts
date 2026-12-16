// The channel's fuzz run at length: 200 rounds of random and mutated second messages, none of which
// makes a channel or throws. `noise.test.ts` runs 20 of them. Run alone, by `npm run perf`.
import { refuseMutatedSecondMessages } from "../testing/noiseVectors";

describe("noise", () => {
  it("random_and_mutated_second_messages_make_no_channel_and_never_throw, over 200 rounds", () => {
    refuseMutatedSecondMessages(200);
  });
});
