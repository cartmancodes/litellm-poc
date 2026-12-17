#!/bin/sh
# `npm run swift:check` (and `make mobile-check`): type-checks the Live Activity widget's Swift
# against the iOS simulator SDK, with every warning an error, twice: the whole widget
# (targets/octet-live, with its _shared files) at the widget's floor (expo-target.config.js's
# deploymentTarget), and the files the app compiles too at the app's floor (Expo's own): _shared, and
# OctetActivityAttributes.swift, whose copy in the module (modules/octet-live/ios) is the same bytes.
# native.contract.test.ts holds each -target equal to its floor.
# The module's Swift (modules/octet-live/ios) imports ExpoModulesCore, so only an app build compiles
# it; its copy of OctetLiveShared.swift is the same bytes as the one checked here.
#
# It uses the developer directory selected (xcode-select, or DEVELOPER_DIR when set). When that has no
# iOS simulator SDK (the Command Line Tools alone have none) and /Applications/Xcode.app exists, it
# uses that Xcode, for its own commands only. With no SDK either way it skips, and passes; but with
# SWIFT_CHECK_REQUIRED set (to anything but empty), as CI's `swift` job sets it, it fails instead.
set -eu
cd "$(dirname "$0")/.."

has_sdk() {
  command -v xcrun >/dev/null 2>&1 && xcrun --sdk iphonesimulator --show-sdk-path >/dev/null 2>&1
}

if ! has_sdk && [ -d /Applications/Xcode.app/Contents/Developer ]; then
  DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
  export DEVELOPER_DIR
fi
if ! has_sdk; then
  if [ -n "${SWIFT_CHECK_REQUIRED:-}" ]; then
    echo "swift:check failed: no Xcode, and SWIFT_CHECK_REQUIRED is set" >&2
    exit 1
  fi
  echo "swift:check skipped: no Xcode"
  exit 0
fi

sdk="iOS $(xcrun --sdk iphonesimulator --show-sdk-version 2>/dev/null) simulator SDK"
xcrun --sdk iphonesimulator swiftc -typecheck -parse-as-library -warnings-as-errors \
  -target arm64-apple-ios17.2-simulator \
  targets/octet-live/*.swift targets/octet-live/_shared/*.swift
echo "swift:check: the widget's Swift type-checks ($sdk, iOS 17.2 floor)"
xcrun --sdk iphonesimulator swiftc -typecheck -parse-as-library -warnings-as-errors \
  -target arm64-apple-ios16.4-simulator \
  targets/octet-live/_shared/*.swift targets/octet-live/OctetActivityAttributes.swift
echo "swift:check: the Swift the app compiles of it type-checks ($sdk, iOS 16.4 floor)"
