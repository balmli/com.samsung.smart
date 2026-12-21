# Changelog

Release notes for the Samsung SmartTV app, newest first.

#### 2.4.0

- Removed the SmartThings connection and its settings, because SmartThings tokens created after 30 December 2024 stop working after 24 hours
- "Set input source" is no longer supported and is hidden for new Flows. Existing Flows with it show an error that explains what to use instead: "Send key" with `KEY_HDMI` (next HDMI input) or `KEY_SOURCE` (source menu)

#### 2.3.3

- Fixed the on/off state and volume not updating for Samsung TVs after version 2.3.2
- Volume control (UPnP) is found again within a minute when the TV doesn't answer the first search, instead of after up to an hour
- Allente added to the Launch app list
- Older encrypted TVs (such as those with an Evolution Kit): key presses are sent more reliably
- Maintenance update with improved stability

#### 2.3.2

- Added a Samsung TV diagnostics tool that you can run on your computer in front of the TV, to help find connection, power, app and volume problems (see `cmd/README.md`)
- Encrypted TVs (e.g. with an Evolution Kit): key presses work again after a pause, because a fresh connection is opened
- TVs that refuse volume and mute readings are no longer asked every few seconds, which reduces log noise
- Maintenance update with improved stability

#### 2.3.1

- Launch app, Close app and App is running accept a typed app ID for apps missing from the list
- Zattoo added to the Launch app list
- New Frame TV Flow actions: "Turn off by holding power for N seconds" and "Set Art Mode on/off"
- YouTube launch retries with the Samsung app ID when the TV answers 403
- Fixed changing the poll interval for encrypted and legacy TVs
- Encrypted driver accepts UA/QA model names (e.g. UA55JU6700)
- Encrypted driver now supports TVs upgraded with an Evolution Kit (e.g. ES-series with SEK-2000), detected via the Model field
- Maintenance update with improved stability

#### 2.2.2

- Improved power-state polling reliability for newer Samsung TVs
- Power transitions now recover cleanly from command failures, polling failures, and timeouts
- Turning off a TV that is already known to be off no longer sends a toggle power command
- Slow successful power changes no longer show Homey's 10-second timeout message
- Application-launch actions now explain authorization failures more clearly
- Added guidance for model-dependent standby wakeups and unexpected power-state Flow triggers

#### 2.1.0

- Added action to close running app
- Improvements to SmartThings API

#### 2.0.0

- Updated pairing

#### 1.9.3

- Bugfix for pairing

#### 1.9.2

- Bugfix for SDK3

#### 1.9.1

- Bugfix for SDK3

#### 1.9.0

- Migrated to SDK3

#### 1.8.7

- Improvements to discover MAC address on boot (thanks to Martijn Poppen)

#### 1.8.6

- Discover MAC address on boot (thanks to Martijn Poppen)

#### 1.8.4

- Improvements for power state

#### 1.8.3

- Minor bug fix
- Do not use SmartThings to check if the TV is on or off

#### 1.8.2

- Added action to manually set the power state

#### 1.8.1

- Fixes for power on / off

#### 1.8.0

- Fetching volume state for TVs that support UPnP
- Fixes for 'Is app running' condition
- Fixes for 'Launch app' action

#### 1.7.11

- Minor bug fix

#### 1.7.10

- Minor bug fix

#### 1.7.9

- Minor bug fix

#### 1.7.8

- Fixed pairing bug
- Added more app IDs

#### 1.7.7

- Minor bug fix

#### 1.7.6

- Added app IDs for Netflix

#### 1.7.5

- Added app ID for Apple TV

#### 1.7.4

- Use static list of apps if fetching apps from the TV fails

#### 1.7.3

- Fixed issue with Secure connection being reset.

#### 1.7.2

- Uses Homey Compose

#### 1.7.1

- Improved readme

#### 1.7.0

- Added support for SmartThings API. Can be enabled in Advanced settings.

#### 1.6.3

- Fix support and source url

#### 1.6.2

- Added Ambient mode (KEY_AMBIENT) to the list of keys

#### 1.6.1

- Added Exit (KEY_EXIT) to the list of keys

#### 1.6.0

- Added 'Is app running' condition (Sansung encrypted)
- Added 'Launch app' action (Sansung encrypted)
- Added 'Launch video on YouTube' action (Sansung encrypted)
- Set min and max for polling interval, issue #16.

#### 1.5.0

- Support turn off for Samsung The Frame

#### 1.4.0

- Added 'Power on/off is in progress' condition (all devices)
- Changed the order of the volume and channel keys (all devices, need to reinstall the device for this to work)
- Added 'Polling interval for TV status (s)' in Advanced settings (all device)
- Added screen to manually set IP address (Samsung encrypted)

#### 1.3.0

- Support for H, HU, J, JU and JS models.

#### 1.2.0

- Faster communication with the TV by keeping the socket open for a while (Samsung)
- Action to change channel (Samsung and Samsung legacy)
- Action to send a list of keys (Samsung and Samsung legacy)

#### 1.1.0

- Fixed 'Samsung (legacy)' device

#### 1.0.5

- Minor bugfixes

#### 1.0.4

- Separate device for older Samsung TVs
- Fixes for newer Samsung TVs

#### 1.0.3

- Improved logic for on / off
- Fixes for newer Samsung TVs

#### 1.0.2

- Added 'Launch video on YouTube' action
- Refresh list of applications every 5 minutes

#### 1.0.1

- Autocomplete for keys

#### 1.0.0

- Initial version
