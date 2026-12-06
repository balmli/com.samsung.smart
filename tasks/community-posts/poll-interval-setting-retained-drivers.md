# Changing the poll interval fails on encrypted and legacy TVs

Status: Fix implemented — [GitHub issue #82](https://github.com/balmli/com.samsung.smart/issues/82)
Pull request: [#83](https://github.com/balmli/com.samsung.smart/pull/83)

Area: Retained `SamsungEncrypted` and `SamsungLegacy` drivers (change approved by the maintainer)

## Problem

Saving a new power state polling interval on a Samsung (encrypted) or Samsung (legacy) device fails with `this.addPollDevice is not a function`.

## Source posts

- [#547](https://community.homey.app/t/app-pro-samsung-smarttv/10019/547) and [#550](https://community.homey.app/t/app-pro-samsung-smarttv/10019/550)

## Evidence

- `onSettings()` in both retained devices called `this.addPollDevice()`, which no longer exists anywhere in the code. `// @ts-ignore` hid it.
- Removing the `@ts-ignore` makes `npm run test:typecheck` fail with `TS2339: Property 'addPollDevice' does not exist` for both devices. That type check is the regression guard; the device classes need the Homey runtime and can't be unit tested here.

## Fix

Call `schedulePowerStatePolling()` from `lib/BaseDevice.ts`, as the maintained driver does.

## Hardware verification

Not tested on an encrypted or legacy TV.
