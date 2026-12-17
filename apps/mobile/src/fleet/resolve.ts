// Link resolution: from an approve link (the Island's Allow) to the session it opens, by the
// pairings and what the store holds. Pure: the Fleet hands it both.
import { keyFor, macOfKey, type Pairing } from "../macs";
import type { ApproveLink } from "../navigation";
import { hasEnded, type OctetState } from "../store";

/**
 * The key of the session whose approval `link` names, now: the link's session on its Mac, by
 * `keyFor`, only while that Mac lists it as live with that approval at the front of its waiting
 * ones; null for the Inbox; undefined while that Mac has not listed since its link was last ready:
 * a list from before the app went to the background, or the link dropped, may hold an approval
 * answered since, so it is not judged. A pairing with no link counts.
 */
export function approveNow(
  pairings: readonly Pick<Pairing, "id" | "channel">[],
  state: OctetState,
  link: ApproveLink,
): string | null | undefined {
  const key = keyFor(pairings, link.channel, link.raw);
  const mac = key === null ? null : macOfKey(key);
  if (key === null || mac === null) return null;
  if (!state.current.has(mac)) return undefined; // not told yet, or not since the link was back
  if (hasEnded(state, key)) return null;
  const row = state.sessions.find((s) => s.id === key);
  // Only the session's front approval: that is the one its Permission card shows, so the screen
  // the link opens is the approval it names. One waiting behind it is the Inbox's.
  return row && row.approvals > 0 && row.approval?.id === link.approval ? key : null;
}
