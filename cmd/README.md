# Samsung TV diagnostics

A test tool for the [Samsung SmartTV app for Homey](https://homey.app/a/com.samsung.smart/).

If your TV cannot be added in Homey, does not turn on, does not open Netflix or YouTube, or does not change the volume,
this tool tests the TV the same way the Homey app does, from your own computer. It tells you what to do next, and
saves a report that you can send to the developer.

You do not need to know which TV model you have, or which Homey driver to use. The tool finds out.

## What you need

- A Windows PC or a Mac on the **same network** (Wi-Fi or cable) as the TV.
- The TV remote. **Sit in front of the TV**: the TV asks you to allow the connection, and the tool asks what you see
  on the screen.
- About 5 minutes.

## 1. Install Node.js (only once)

1. Go to [nodejs.org](https://nodejs.org/) and download the version marked **LTS**.
2. Open the downloaded file and install with the default choices.

## 2. Download the app

1. Download [com.samsung.smart-main.zip](https://github.com/balmli/com.samsung.smart/archive/refs/heads/main.zip).
2. Extract it (Windows: right-click > Extract All; Mac: double-click). You get a folder called `com.samsung.smart-main`.

If you use git, `git clone https://github.com/balmli/com.samsung.smart.git` works too.

## 3. Run the test

Open a terminal in the extracted folder:

- **Windows:** open the `com.samsung.smart-main` folder in File Explorer, click in the address bar, type `cmd` and
  press Enter.
- **Mac:** open Terminal (Cmd + Space, type `Terminal`), type `cd ` (with a space), drag the `com.samsung.smart-main`
  folder into the Terminal window, and press Enter.

Then type these two lines, pressing Enter after each. The first one takes a minute or two.

```
npm ci
npm run diagnostics
```

To run the test again later, only `npm run diagnostics` is needed.

If the developer sent you a single file called `samsung-tv-diagnostics.cjs` instead, you can skip step 2 and run it
directly: `node %USERPROFILE%\Downloads\samsung-tv-diagnostics.cjs` (Windows) or
`node ~/Downloads/samsung-tv-diagnostics.cjs` (Mac).

## 4. Follow the instructions

Turn the TV on first. The tool then goes through these steps, and tells you before it does something on the TV:

1. Checks the network of your computer.
2. Searches for the TV. If it is not found, you can type the TV's IP address
   (on the TV: Settings > General > Network > Network Status > IP Settings).
3. Checks which network ports the TV answers on.
4. Reads the model, year and features of the TV, and tells you which driver to use in Homey.
5. Connects to the TV. **The TV may ask you to allow "homey". Choose Allow.** Some older TVs show a PIN code instead,
   which you type into the terminal.
6. Turns the volume up and down, and mutes for a moment. You answer whether you saw it on the TV.
7. Reads and sets the volume level (used for the volume slider in Homey).
8. Opens Netflix and YouTube, and closes them again.
9. Turns the TV off, and on again with Wake-on-LAN (the way Homey turns the TV on).

You can skip a test by answering `n`. Press Ctrl + C to stop at any time; the report is saved anyway.

## 5. Send the report

At the end, the tool shows a summary and **what to do next**, and saves a report on your Desktop, called something
like `samsung-tv-report-2026-12-08-093015.md`. It is a text file that you can open and read.

Send the report to the developer, as asked: in the Samsung SmartTV topic on the
[Homey Community forum](https://community.homey.app/), or attached to a
[GitHub issue](https://github.com/balmli/com.samsung.smart/issues).

The report contains the TV's model, IP address and MAC address, and the results of the tests. Pairing tokens,
encryption keys and your Wi-Fi network name are removed. Nothing is sent anywhere by the tool itself.

## If something goes wrong

- **Windows asks whether to allow Node.js on the network:** choose Allow (private networks is enough).
- **Mac asks whether Terminal may find devices on the local network:** choose Allow. If you said no earlier, turn it
  on under System Settings > Privacy & Security > Local Network.
- **`npm` or `node` is not recognized:** Node.js is not installed, or the terminal was opened before it was
  installed. Close the terminal, open a new one, and try again.
- **Windows PowerShell says that running scripts is disabled:** use Command Prompt (`cmd`) instead, or type
  `npm.cmd` instead of `npm`.
- **No TV found:** check that the TV is on, and that the computer is not on a guest network or connected to a VPN.

## Options

You normally do not need these.

| Option            | What it does                                                         |
| ----------------- | -------------------------------------------------------------------- |
| `--ip <address>`  | IP address of the TV; skips the search. Example: `--ip 192.168.1.50` |
| `--mac <address>` | MAC address of the TV, if Wake-on-LAN cannot find it                 |
| `--out <folder>`  | Folder for the report (default: the Desktop)                         |
| `--skip-power`    | Do not turn the TV off and on                                        |
| `--skip-apps`     | Do not open Netflix and YouTube                                      |
| `--verbose`       | Show the detailed log while testing                                  |
| `--help`          | Show help                                                            |

Add options after `--`, for example: `npm run diagnostics -- --ip 192.168.1.50 --skip-power`

---

## For developers

The CLI lives in `cmd/` as its own (private) npm package. It does not have its own Samsung
protocol code: it imports the app's clients from `../lib` and `../drivers/*/…Client.ts` (with a small Homey shim for
translations, timers, ARP and the local IP address), so it behaves like the app. Driver detection follows the
drivers' own pairing checks. [esbuild](https://esbuild.github.io/) bundles everything, including the app's npm
dependencies, into one file, `dist/samsung-tv-diagnostics.cjs`, which only needs Node.js 22.13 or newer.

```bash
npm ci                     # in the repository root: the app's dependencies are bundled too
cd cmd
npm ci
npm run typecheck          # tsc, including the app code it imports
npm test                   # unit tests (node:test)
npm run build              # dist/samsung-tv-diagnostics.cjs
node dist/samsung-tv-diagnostics.cjs --help
```

All scripts are plain Node.js (no shell commands), so they work on Windows, macOS and Linux.
CI (`.github/workflows/diagnostics-cli.yml`) runs them on all three and uploads the bundle as a build artifact.

Source layout:

- `src/cli.ts` – command-line options.
- `src/diagnose.ts` – the flow of the steps, summary and saving the report (also on Ctrl + C).
- `src/steps/` – the tests: finding the TV, ports and details (`discover.ts`), pairing, keys, UPnP volume and apps
  (`control.ts`), power off and Wake-on-LAN (`power.ts`).
- `src/detect.ts` – picks the driver; `src/advice.ts` – what to do next; `src/report.ts` – the Markdown report.
- `src/clients.ts` – creates the app's clients with the Homey shim.

Users run it from a checkout of this repository with `npm ci && npm run diagnostics` (root script: installs and
builds `cmd/`, then runs the bundle). The package is not published to npm. The single bundled file is also uploaded as
an artifact by CI, if you want to send just that file.
