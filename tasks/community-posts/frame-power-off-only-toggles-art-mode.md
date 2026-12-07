# Frame TV power off only toggles Art Mode after a firmware update

Status: In progress, needs hardware test

GitHub issue: https://github.com/balmli/com.samsung.smart/issues/90
Pull request: https://github.com/balmli/com.samsung.smart/pull/91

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

## December 2026 report

Jasper: The Frame 2022 (QE65LS03BAUXXN), firmware 1720, app 2.2.2, "Frame TV support" on. From Art Mode, Turn off (5 s hold), "Set power state off" and `KEY_POWEROFF` all leave the TV in Art Mode. From TV mode, Turn off powers it fully off. Turn on from fully off now starts live TV instead of Art Mode. So the setting is not the cause on this TV.

Changes for issue 90 (untested on hardware, Jasper offered to test):

- Action "Turn off by holding the power button for N seconds" (1 to 10, try 3), as Home Assistant and homebridge-samsung-tizen hold for about 3 s.
- Action "Set Art Mode on/off", sent on the `com.samsung.art-app` channel as samsungtvws 3.x does. The old `artMode()` used the remote control channel, which Samsung removed in a 2021/2022 Frame update.
- Existing Turn off is unchanged until a hold time is confirmed.

If no hold time works from Art Mode, SmartThings power off is the remaining option (homebridge-samsung-tizen says newer Frames can't be fully powered off through the local API).

## Hardware verification

Requires a Frame TV on current firmware.
