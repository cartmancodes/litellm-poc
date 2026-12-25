// The Live Activity's cross-file contracts, read from the Swift and the configs as text: the type
// push-to-start matches on, the content state's fields, the kinds and their poses, the App Group
// and the other constants OctetLiveShared.swift shares (held equal to the TypeScript ones), the
// Deny hand-off, the entitlements, the iOS floors and STALE_AFTER against the hub's. They hold
// however the Swift is written; native.source.test.ts pins its statements. What jest can't check:
// the widget's Swift (targets/octet-live, _shared included) is type-checked against the iOS
// simulator SDK by `npm run swift:check` (skipped where there is no Xcode), at the widget's floor
// and, for the files the app compiles too, at the app's; the module's Swift imports
// ExpoModulesCore, so only an app build compiles it; and only a device shows the activity (README,
// "Live Activity" and "Device pass").
import { readFileSync } from "node:fs";
import path from "node:path";

import appJson from "../../app.json";
import widgetPoses from "../../scripts/widgetPoses.json";
import { DENIES_HELD, DENY_MAX_AGE_MS } from "../../src/activityDeny";
import { ENTRIES_BYTES, ENTRIES_LIMIT } from "../../src/activityModel";
import { ACTIVITY_ATTRIBUTES_TYPE, ACTIVITY_KINDS, ACTIVITY_STATE_FIELDS, APP_GROUP } from "./index";

const app = path.resolve(__dirname, "..", "..");
const read = (...parts: string[]): string => readFileSync(path.join(app, ...parts), "utf8");

const SWIFT_FILES = [
  "modules/octet-live/ios/OctetLiveModule.swift",
  "modules/octet-live/ios/OctetLiveShared.swift",
  "targets/octet-live/OctetLiveWidget.swift",
  "targets/octet-live/_shared/DenyIntent.swift",
  "targets/octet-live/_shared/OctetLiveShared.swift",
];
const shared = read("modules", "octet-live", "ios", "OctetLiveShared.swift");
/** A shared constant's value as written: `static let name = value` or `static let name: Type = value`. */
const value = (name: string): string | undefined =>
  new RegExp(`static let ${name}(?:: \\w+)? = "?([^"\\n]+)"?`).exec(shared)?.[1];

const moduleAttributes = read("modules", "octet-live", "ios", "OctetActivityAttributes.swift");
const widgetAttributes = read("targets", "octet-live", "OctetActivityAttributes.swift");
const moduleSwift = read("modules", "octet-live", "ios", "OctetLiveModule.swift");
const widgetSwift = read("targets", "octet-live", "OctetLiveWidget.swift");
const denySwift = read("targets", "octet-live", "_shared", "DenyIntent.swift");
const podspec = read("modules", "octet-live", "ios", "OctetLive.podspec");

/** The `let name: Type` lines inside `struct ContentState`. */
function contentStateFields(swift: string): Record<string, string> {
  const body = /struct ContentState\b[^{]*\{([\s\S]*?)\n\s*\}/.exec(swift)?.[1] ?? "";
  const fields: Record<string, string> = {};
  for (const m of body.matchAll(/^\s*(?:public\s+)?(?:let|var)\s+(\w+)\s*:\s*(\w+)/gm)) {
    fields[m[1] as string] = m[2] as string;
  }
  return fields;
}

describe("the ActivityAttributes type", () => {
  it("is named exactly as the hub's attributes-type, with no attributes of its own", () => {
    expect(moduleAttributes).toMatch(new RegExp(`struct ${ACTIVITY_ATTRIBUTES_TYPE}\\s*:\\s*ActivityAttributes\\b`));
    const outside = moduleAttributes.replace(/struct ContentState\b[^{]*\{[\s\S]*?\n\s*\}/, "");
    expect(outside).not.toMatch(/^\s*(?:public\s+)?(?:let|var)\s+\w+\s*:/m);
  });

  it("is the same file in the module and in the widget, so both decode one shape", () => {
    expect(widgetAttributes).toBe(moduleAttributes);
  });

  it("declares the hub's content-state fields, with matching Swift types", () => {
    const swiftType: Record<string, string> = { String: "string", Int: "number", Double: "number" };
    const fields = contentStateFields(moduleAttributes);
    expect(Object.keys(fields).sort()).toEqual(Object.keys(ACTIVITY_STATE_FIELDS).sort());
    for (const [name, type] of Object.entries(fields)) {
      expect([name, swiftType[type]]).toEqual([name, ACTIVITY_STATE_FIELDS[name as keyof typeof ACTIVITY_STATE_FIELDS]]);
    }
  });
});

describe("the shared constants", () => {
  it("the two copies of the shared constants are the same bytes", () => {
    expect(read("targets", "octet-live", "_shared", "OctetLiveShared.swift")).toBe(shared);
  });

  it("each shared constant is the TypeScript one", () => {
    expect(value("appGroup")).toBe(APP_GROUP);
    expect(Number(value("entries"))).toBe(ENTRIES_LIMIT);
    expect(Number(value("entriesBytes"))).toBe(ENTRIES_BYTES);
    expect(Number(value("deniesWaiting"))).toBe(DENIES_HELD);
    expect(Number(value("denyMaxAge")) * 1_000).toBe(DENY_MAX_AGE_MS);
  });

  it("no Swift file spells the App Group out again", () => {
    for (const file of SWIFT_FILES.filter((f) => !f.endsWith("OctetLiveShared.swift"))) {
      expect([file, read(...file.split("/")).includes(APP_GROUP)]).toEqual([file, false]);
    }
  });

  it("are compiled into the module by its podspec's sources", () => {
    // The target's copy sits directly in _shared, which @bacons/apple-targets compiles into the
    // widget and the app (it globs `_shared/*`, one level).
    expect(podspec).toContain("s.source_files = '**/*.{h,m,swift}'");
  });
});

describe("the Expo module", () => {
  it("is linked on iOS only, under the name the wrapper asks for", () => {
    const config = JSON.parse(read("modules", "octet-live", "expo-module.config.json")) as {
      platforms: string[];
      apple?: { modules?: string[] };
      android?: unknown;
    };
    expect(config.platforms).toEqual(["apple"]);
    expect(config.apple?.modules).toEqual(["OctetLiveModule"]);
    expect(config.android).toBeUndefined();
    expect(moduleSwift).toMatch(/class OctetLiveModule\s*:\s*Module\b/);
    expect(moduleSwift).toMatch(/Name\("OctetLive"\)/);
    expect(read("modules", "octet-live", "src", "OctetLiveModule.ts")).toMatch(
      /requireOptionalNativeModule<[^>]+>\("OctetLive"\)/,
    );
  });

  it("sends the three events the wrapper listens for", () => {
    expect(moduleSwift).toMatch(/Events\("pushToken",\s*"pushToStartToken",\s*"deny"\)/);
  });

  it("installs where the app does: Expo's own iOS floor, not the Island's", () => {
    const expoCore = readFileSync(path.join(app, "node_modules", "expo-modules-core", "ExpoModulesCore.podspec"), "utf8");
    const floor = /:ios\s*=>\s*'([\d.]+)'/.exec(expoCore)?.[1];
    expect(floor).toBe("16.4");
    expect(/:ios\s*=>\s*'([\d.]+)'/.exec(podspec)?.[1]).toBe(floor);
  });

  it("has the widget's Swift that the app compiles too type-checked by `npm run swift:check` at the app's floor", () => {
    const expoCore = readFileSync(path.join(app, "node_modules", "expo-modules-core", "ExpoModulesCore.podspec"), "utf8");
    const floor = /:ios\s*=>\s*'([\d.]+)'/.exec(expoCore)?.[1];
    expect(read("scripts", "swift-check.sh")).toContain(
      `-target arm64-apple-ios${floor}-simulator \\\n  targets/octet-live/_shared/*.swift targets/octet-live/OctetActivityAttributes.swift`,
    );
  });

  it("keeps the activity type behind iOS 17.2, so the compiler guards every ActivityKit call", () => {
    for (const swift of [moduleAttributes, widgetAttributes]) {
      expect(swift).toMatch(/@available\(iOS 17\.2, \*\)\s*\nstruct OctetActivity\b/);
    }
    expect(denySwift).toMatch(/@available\(iOS 17\.2, \*\)\s*\nstruct DenyIntent\b/);
  });

  it("is unsupported below iOS 17.2", () => {
    expect(moduleSwift).toMatch(
      /Function\("isSupported"\) \{ \(\) -> Bool in\s*if #available\(iOS 17\.2, \*\) \{\s*return ActivityAuthorizationInfo\(\)\.areActivitiesEnabled\s*\}\s*return false/,
    );
  });
});

describe("the widget target", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const target = require("../../targets/octet-live/expo-target.config.js") as {
    type: string;
    name?: string;
    deploymentTarget?: string;
    entitlements?: Record<string, unknown>;
  };

  it("is a widget for iOS 17.2 in the App Group", () => {
    expect(target.type).toBe("widget");
    expect(target.deploymentTarget).toBe("17.2");
    expect(target.entitlements?.["com.apple.security.application-groups"]).toEqual([APP_GROUP]);
  });

  it("is type-checked by `npm run swift:check` at its own floor", () => {
    expect(read("scripts", "swift-check.sh")).toContain(`-target arm64-apple-ios${target.deploymentTarget}-simulator`);
  });

  it("draws the activity configured for the attributes type", () => {
    expect(widgetSwift).toMatch(new RegExp(`ActivityConfiguration\\(for: ${ACTIVITY_ATTRIBUTES_TYPE}\\.self\\)`));
    expect(widgetSwift).toMatch(/DynamicIsland\s*\{/);
    for (const region of ["compactLeading", "compactTrailing", "minimal"]) {
      expect(widgetSwift).toContain(`${region}:`);
    }
  });

  it("shows the mascot pose for each kind from the target's assets", () => {
    for (const pose of Object.values(widgetPoses)) {
      expect(widgetSwift).toContain(`"mascot-${pose}"`);
    }
    // It names the kinds the content state carries, and each kind's look is that kind's pose.
    const kinds = /enum Kind: String \{\s*case ([\w, ]+)\n/.exec(widgetSwift)?.[1]?.split(/,\s*/);
    expect(kinds?.sort()).toEqual([...ACTIVITY_KINDS].sort());
    for (const [kind, pose] of Object.entries(widgetPoses)) {
      expect(widgetSwift).toMatch(new RegExp(`case \\.${kind}:\\s*return \\(\\s*"mascot-${pose}"`));
    }
  });

  it("gives every symbol words of its own, so VoiceOver never reads the done mark as \"Selected\"", () => {
    const symbols = [...widgetSwift.matchAll(/Image\(systemName: "[^"]+"\)((?:\s*\.[^\n]+)*)/g)];
    expect(symbols.length).toBeGreaterThan(0);
    for (const [symbol, modifiers = ""] of symbols) {
      expect([symbol, /\.accessibilityLabel\(/.test(modifiers)]).toEqual([symbol, true]);
    }
    // The compact Island has no title beside the mark: there the mark is what says done.
    expect(widgetSwift).toMatch(/struct CompactTrailing[\s\S]*Elapsed\(shown: shown, saysDone: true\)/);
  });

  it("opens Allow as an approve link, and Deny through the intent", () => {
    expect(widgetSwift).toContain('"octet://approve/');
    expect(widgetSwift).toContain("DenyIntent(mac: state.mac, session: state.session, approval:");
    expect(widgetSwift).toMatch(/Button\(intent: deny\)/);
    expect(denySwift).toMatch(/struct DenyIntent\s*:\s*LiveActivityIntent\b/);
  });
});

describe("the App Group contract", () => {
  it("is the group in app.json, the module, the widget and the intent", () => {
    expect(appJson.expo.ios.entitlements["com.apple.security.application-groups"]).toEqual([APP_GROUP]);
    expect(shared).toContain(`static let appGroup = "${APP_GROUP}"`);
    for (const swift of [moduleSwift, widgetSwift, denySwift]) {
      expect(swift).toContain("UserDefaults(suiteName: OctetLiveKeys.appGroup)");
    }
  });

  it("keeps the entries under one key the module writes and the widget reads", () => {
    expect(moduleSwift).toContain('"entries"');
    expect(widgetSwift).toContain('"entries"');
  });

  it("hands each deny over under its own deny.<uuid> key, pinged by one Darwin notification", () => {
    expect(shared).toContain('static let denyPrefix = "deny."');
    for (const swift of [moduleSwift, denySwift]) {
      expect(swift).toContain("OctetLiveKeys.denyPrefix");
      expect(swift).not.toContain('"deny."');
      expect(swift).toContain('"dev.octet.mobile.deny"');
      // No shared list that a read-modify-write could lose a deny from.
      expect(swift).not.toMatch(/array\(forKey:/);
      expect(swift).not.toContain('"denies"');
    }
    expect(denySwift).toContain("UUID().uuidString");
    expect(moduleSwift).toMatch(/hasPrefix\(OctetLiveKeys\.denyPrefix\)/);
    expect(moduleSwift).toMatch(/removeObject\(forKey: key\)/);
  });
});

describe("the stale-date", () => {
  it("the app's starts and updates go stale when the hub's do: its STALE_AFTER on", () => {
    // Without a stale-date an activity the app drove (and the hub can't push for) shows an old
    // approval at full strength until iOS's own cap, and an app update clears the hub's date.
    const hub = readFileSync(path.join(app, "..", "..", "crates", "octet-hub", "src", "activity.rs"), "utf8");
    const hubSeconds = Number(/const STALE_AFTER: u64 = (\d+);/.exec(hub)?.[1]);
    expect(hubSeconds).toBeGreaterThan(0);
    expect(Number(value("staleAfter"))).toBe(hubSeconds);
    expect(moduleSwift).toMatch(
      /ActivityContent\(\s*state: state, staleDate: Date\(\)\.addingTimeInterval\(OctetLiveLimits\.staleAfter\)\)/,
    );
    expect(moduleSwift).not.toMatch(/staleDate: nil/);
  });
});
