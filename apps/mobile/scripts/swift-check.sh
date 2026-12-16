#!/bin/sh
# `npm run swift:check`: type-checks the Live Activity widget's Swift (targets/octet-live, with its
# _shared files) against the iOS simulator SDK, at the widget's floor (expo-target.config.js's
# deploymentTarget; native.contract.test.ts holds the two equal). The module's Swift
# (modules/octet-live/ios) imports ExpoModulesCore, so only an app build compiles it; its copy of
# OctetLiveShared.swift is the same bytes as the one checked here.
#
# It uses the developer directory selected (xcode-select, or DEVELOPER_DIR when set). When that has no
# iOS simulator SDK (the Command Line Tools alone have none) and /Applications/Xcode.app exists, it
# uses that Xcode, for its own commands only. With no SDK either way it skips, and passes.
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
  echo "swift:check skipped: no Xcode"
  exit 0
fi

xcrun --sdk iphonesimulator swiftc -typecheck -parse-as-library \
  -target arm64-apple-ios17.2-simulator \
  targets/octet-live/*.swift targets/octet-live/_shared/*.swift
echo "swift:check: the widget's Swift type-checks (iOS $(xcrun --sdk iphonesimulator --show-sdk-version 2>/dev/null) simulator SDK, iOS 17.2 floor)"
