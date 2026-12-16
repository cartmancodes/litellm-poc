// Turning every push off, the way the app does: Settings has a switch for each kind and none for
// all, so notifications go off when the last kind that is on does. Not imported by the app.
import type { Fleet } from "../fleet/fleet";
import { saveSettings } from "../persist";

/** `fleet`'s notifications turned off: the one kind left on (approvals) turned off, which sends
 * every Mac a null token and saves them off. */
export async function turnOffNotifications(fleet: Fleet): ReturnType<Fleet["setPushKind"]> {
  await saveSettings({ pushKinds: { approvals: true, errors: false, turns: false } });
  return fleet.setPushKind("approvals", false);
}
