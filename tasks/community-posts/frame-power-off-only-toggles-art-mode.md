# Frame TV power off only toggles Art Mode after a firmware update

Status: Needs more information

Area: Maintained `Samsung` driver power control

## Problem

Since a recent Frame firmware update, "turn off" from the app switches the Frame to Art Mode instead of powering it off. Pressing off again fails with "Power off in progress...". The physical remote needs a long press to power off fully.

## Source posts

- [#677](https://community.homey.app/t/app-pro-samsung-smarttv/10019/677), [#678](https://community.homey.app/t/app-pro-samsung-smarttv/10019/678), [#679](https://community.homey.app/t/app-pro-samsung-smarttv/10019/679)
- [#683](https://community.homey.app/t/app-pro-samsung-smarttv/10019/683) and [#684](https://community.homey.app/t/app-pro-samsung-smarttv/10019/684)

## Current code observations

- `drivers/Samsung/SamsungClient.ts#turnOff()` holds `KEY_POWER` for 5 seconds only when the `frameTVSupport` setting is on; otherwise it sends a single click, which a Frame treats as "Art Mode".
- `frameTVSupport` is set from the TV's `FrameTVSupport` field at pairing only. A TV paired before that field was reported, or one that reports it differently after an update, keeps it off. Users can tick "Frame TV support" in Advanced settings.
- The second press fails because `turnOnOff()` rejects while a power transition is in progress.

## Next steps

- Ask affected users whether "Frame TV support" is ticked, and whether ticking it fixes power off.
- If it is already ticked, the 5 second hold may be too short for the new firmware; compare with the remote's long press.
- Consider refreshing `frameTVSupport` from `/api/v2/` when the device comes online.

## Hardware verification

Requires a Frame TV on current firmware.
