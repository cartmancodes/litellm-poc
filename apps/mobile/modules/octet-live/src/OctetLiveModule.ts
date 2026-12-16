import { NativeModule, requireOptionalNativeModule } from "expo";

import type { ActivityState } from "../index";

/** The events exactly as the Swift module sends them; index.ts checks each one before passing it on. */
export type OctetLiveEvents = {
  pushToken: (event: unknown) => void;
  pushToStartToken: (event: unknown) => void;
  deny: (event: unknown) => void;
};

declare class OctetLiveNative extends NativeModule<OctetLiveEvents> {
  isSupported(): boolean;
  start(state: ActivityState): Promise<void>;
  update(state: ActivityState): Promise<void>;
  end(): Promise<void>;
  /** Replaces the App Group's entries with this JSON object. */
  setEntries(json: string): Promise<void>;
  /** The app's send for Deny request `id` settled: ends its background task and acks it. */
  denySettled(id: string): void;
  /** The token hand-over in the background settled: ends its background task. */
  handOverSettled(): void;
}

/**
 * The native module, or null where there is none: Android (the module is iOS-only), Expo Go, jest
 * and the web. index.ts turns null into no-ops.
 */
export default requireOptionalNativeModule<OctetLiveNative>("OctetLive");
