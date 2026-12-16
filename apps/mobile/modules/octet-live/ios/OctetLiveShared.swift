import Foundation

// What the Octet Live module and the widget extension must agree on. This file is kept twice, as
// the same bytes: modules/octet-live/ios/OctetLiveShared.swift, compiled into the module, and
// targets/octet-live/_shared/OctetLiveShared.swift, compiled into the widget and the app.
// modules/octet-live/native.contract.test.ts holds the two copies equal and each value equal to the
// TypeScript one (APP_GROUP, ENTRIES_LIMIT, ENTRIES_BYTES, DENIES_HELD, DENY_MAX_AGE_MS).

/// The App Group the app and the widget share, and the keys of the Deny hand-off in it.
enum OctetLiveKeys {
  /// The App Group in app.json's entitlements and the widget target's.
  static let appGroup = "group.dev.octet.mobile"
  /// Each Deny tapped in the widget waits under its own `deny.<uuid>` key.
  static let denyPrefix = "deny."
  /// The app's ack of each Deny, `denied.<uuid>`, written once JavaScript says its send settled:
  /// DenyIntent waits for it before it returns (and iOS suspends the app).
  static let deniedPrefix = "denied."
}

/// How much the App Group holds, and for how long.
enum OctetLiveLimits {
  /// The entries JSON holds at most this many sessions...
  static let entries = 64
  /// ...within this many bytes (64 KiB). The module refuses more; the widget reads no larger store.
  static let entriesBytes = 65536
  /// At most this many denies wait for the app; a tap past them is dropped.
  static let deniesWaiting = 16
  /// A Deny (or an ack) older than this, in seconds (10 minutes), is dropped, not sent: its
  /// approval has long moved on.
  static let denyMaxAge: TimeInterval = 600
  /// How long, in seconds (15 minutes), a start or update from the app shows before iOS marks it
  /// stale, unless another comes: the hub's STALE_AFTER (crates/octet-hub/src/activity.rs), so an
  /// activity the app drove dims like one the hub pushed when nobody can update it.
  static let staleAfter: TimeInterval = 900
}
