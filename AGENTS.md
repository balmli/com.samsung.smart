# AGENTS.md

## Project overview

This repository contains `com.samsung.smart`, a Homey SDK v3 app written in TypeScript for controlling Samsung Smart TVs. It contains three protocol-specific drivers:

- [`drivers/Samsung/`](drivers/Samsung/) supports newer TVs through the Samsung WebSocket API on ports 8001/8002.
- [`drivers/SamsungEncrypted/`](drivers/SamsungEncrypted/) supports H/HU/J/JU/JS models that require encrypted or model-specific pairing.
- [`drivers/SamsungLegacy/`](drivers/SamsungLegacy/) supports older TVs through the legacy TCP protocol on port 55000.

## Driver maintenance policy

Only [`drivers/Samsung/`](drivers/Samsung/) is maintained. [`drivers/SamsungEncrypted/`](drivers/SamsungEncrypted/) and [`drivers/SamsungLegacy/`](drivers/SamsungLegacy/) are retained for existing users, but must not be changed unless the user explicitly requests it. The maintainer cannot reliably test those TV families.

- Do not refactor, reformat, modernize, or add features to the encrypted or legacy drivers as part of work on the maintained Samsung driver.
- Do not claim encrypted or legacy compatibility from unit tests alone.
- Prefer a maintained-driver override over changing shared behavior when the change is specific to modern TVs.
- Changes under `lib/` can still affect all three drivers. Inspect those effects, minimize them, and state any unverified compatibility risk.
- Do not remove the retained drivers from manifests, Flow filters, or packaging unless explicitly requested.
- Root Prettier excludes the encrypted and legacy driver directories to prevent incidental formatting changes.

## Runtime and tooling

- Use Node 24.16.0 as specified by `.nvmrc`. The project uses Homey SDK v3, TypeScript 6, npm, ESLint flat config, and Prettier 3.
- Install root dependencies with `npm ci`. All dependencies, including `@balmli/homey-samsung-encryption`, come from the public npm registry, so no token is needed.
- `cmd/` is a separate, private CLI package (the Samsung TV diagnostics) with its own package manifest, lockfile, TypeScript config, and lifecycle. Do not update it as a side effect of root app tooling or dependency work. It imports the app's protocol clients from `lib/` and `drivers/*/…Client.ts` and bundles them with esbuild, so changes there also change the CLI: run `npm run typecheck && npm test && npm run build` in `cmd/` after changing them (root `npm ci` first). CI for it is `.github/workflows/diagnostics-cli.yml` (Windows, macOS, Linux) Users run it from a checkout with `npm ci && npm run diagnostics` (root script); it is not published to npm. See [cmd/README.md](cmd/README.md).
- Do not upgrade dependencies, change the Node baseline, migrate the test framework, or convert module systems as part of an unrelated change.
- CI (`.github/workflows/validate.yml`) calls the shared workflow `homey-app.yml` in https://github.com/balmli/.github: `npm ci`, a production dependency audit, build, `npm run lint && npm run test:typecheck`, `npm test --ignore-scripts` and Homey `publish`-level validation. Change the shared checks there, not in this repository.

Useful root commands:

- `npm run build` — compile app sources to `.homeybuild/`.
- `npm run format` — format supported repository files with Prettier.
- `npm run format:check` — check formatting without changing files.
- `npm run lint` — run the Prettier check followed by ESLint.
- `npm run test:typecheck` — type-check application and test sources without emitting files.
- `npm test` — type-check, run the Mocha suite, run Homey validation through `posttest`, and restore Prettier formatting of generated `app.json`.
- `npm test --ignore-scripts` — run only the existing Mocha suite, as CI does before its separate Homey validation action.
- `homey app validate --level publish` — run publish-level manifest validation locally.
- `homey app run` — run the app on a configured Homey for integration testing.

## Repository map

- `app.ts` initializes app-level Homey Flow cards.
- `lib/SamsungBase.ts` defines the shared `SamsungClient` contract and common command behavior.
- `lib/BaseDevice.ts` owns shared Homey capabilities, polling, power transitions, migration, and device lifecycle behavior.
- `lib/BaseDriver.ts` contains common driver initialization.
- `lib/UPnPClient.ts` controls volume where TVs expose the UPnP service.
- `lib/SmartThings.ts` provides optional SmartThings input-source control.
- `lib/InputSources.ts` holds the fixed input-source list (HDMI 1-4, TV) that "Set input source" sends as remote control keys without SmartThings, and maps SmartThings source ids in existing Flows to those keys.
- `lib/SamsungConfig.ts` and `lib/types.ts` define settings access and shared types.
- `drivers/Samsung/` contains the maintained modern client, Homey device, driver, pairing view, settings, and assets.
- `drivers/SamsungEncrypted/` and `drivers/SamsungLegacy/` contain retained, unmaintained protocol implementations.
- `.homeycompose/` is the source of truth for app metadata, Flow cards, and shared driver setting fragments.
- `app.json` is generated by Homey Compose. Do not edit it directly.
- `locales/en.json` contains user-visible translations and errors.
- `test/` contains the existing Mocha/Chai tests and lightweight Homey mocks. Mocha loads the TypeScript tests through tsx (`mocha --import=tsx`), which only strips types; `npm run test:typecheck` does the type checking. tsx keeps `require()` as plain Node does, so ESM-only packages still need `.default`. The suite must exit by itself: settle or close everything a test starts (pending promises with timers, sockets, servers) instead of adding `--exit`. It is intentionally excluded from root Prettier until test modernization is requested.
- `tasks/community-posts/` contains one Markdown file per candidate issue triaged from Samsung SmartTV community posts published after the 2.1.0 release. These files are tracked project input but are excluded from Homey packages through `.homeyignore`.
- `cmd/` contains the Samsung TV diagnostics CLI: an interactive, driver-independent test that users run on their own computer in front of the TV. It finds the TV, checks ports, reads TV details, picks the driver, tests pairing, keys, UPnP volume, Netflix/YouTube and Wake-on-LAN, and writes a shareable Markdown report. Ask users with connection, power, app or volume problems to run it (download or clone this repo, then `npm ci && npm run diagnostics`) and share the report.

## Triaged issue backlog

The files under [`tasks/community-posts/`](tasks/community-posts/) record reports and maintenance leads, not confirmed defects. A community report alone is not sufficient evidence to change production behavior. Preserve its source links, observations, acceptance criteria, and hardware limitations when turning a task into a GitHub issue.

The current candidate issues cover:

- lifecycle and power state: app-running triggers, false power transitions, polling disabling or stalling, and transitions stuck in progress;
- power commands and connectivity: unreliable Wake-on-LAN, power-off turning a TV on, and secure-connection pairing failures;
- Flow and feature gaps: missing change-channel support, a Frame Art Mode condition, and Frame power off only toggling Art Mode;
- integrations and media control: incomplete installed-app discovery, SmartThings input-source failures, unavailable volume setting, and unauthorized YouTube launch.

Before implementing any task, prove the reported bug with a focused regression test that fails for the expected reason. If automated reproduction is impossible, implementation is allowed only when the defect is otherwise certain from deterministic code, manifest, protocol, or reproduced hardware evidence. Document that evidence in the task and GitHub issue. If neither standard is met, keep the item as an investigation and do not change production code or claim it as fixed.

## Protocol and device invariants

- Preserve the separation between Samsung remote control, UPnP volume control, Wake-on-LAN power-on, and SmartThings input control. They have different availability and failure modes.
- Keep wire formats, pairing, ports, and model-specific behavior in the relevant driver client. Put truly shared behavior in `lib/` only after checking its impact on retained drivers.
- When changing the `SamsungClient` interface, update every implementation required for compilation, but do not otherwise modify retained driver behavior without explicit approval.
- Preserve command validation: supported key codes, at most 100 expanded keys, and explicit delays between 1 and 9999 milliseconds.
- Preserve configurable key and channel delays; TVs may ignore commands sent too quickly.
- Preserve existing device data IDs, stored setting keys, capability IDs, and Flow card IDs. Existing paired devices and user Flows depend on them.
- Treat changes to settings, capabilities, pairing data, or store values as migrations. Migrations must be idempotent.
- Keep polling bounded and configurable. Avoid tight retry loops or broad LAN scans outside pairing.
- Pairing discovery must deduplicate devices and honor disconnect and timeout state.
- Clear Homey timers and stop rescheduling work after device deletion.

## Homey manifest and Flow changes

- Edit `.homeycompose/app.json`, `.homeycompose/flow/**/*.json`, driver `*.compose.json` files, or shared setting fragments as appropriate. Never hand-edit generated root `app.json`.
- Flow card IDs under `.homeycompose/flow/` must match registrations in `app.ts`.
- Driver filters must include only protocol families that implement the action or condition. Retained filters are not an invitation to change unmaintained drivers.
- Add or update `locales/en.json` for user-facing validation, availability, or pairing messages. Use `this.homey.__()` instead of hard-coded UI text.
- When adding or renaming a setting, update its compose definition, `DeviceSettings` in `lib/types.ts`, defaults, initialization, and `onSettings` handling for every explicitly supported driver.
- After compose changes, run publish-level Homey validation and inspect the generated `app.json` diff for unintended changes. Format `app.json` after generation.

## Coding conventions

- Prettier owns formatting for files not listed in `.prettierignore`. Run `npm run format` after editing supported files.
- Follow the existing architecture and keep changes narrowly scoped. Do not combine feature work with dependency upgrades, broad cleanup, or protocol refactoring.
- Use `DeviceSettings` enum values instead of repeating setting-key strings.
- Prefer existing interfaces and dependency injection (`config`, `logger`, `homeyIpUtil`, and device mocks) so logic remains testable.
- Use the app/device logger rather than `console.*`. Include relevant device and operation context without logging credentials.
- Await Homey state changes and network operations when ordering matters. Handle recoverable failures without terminating polling or lifecycle loops.
- Use `this.homey.setTimeout` and `this.homey.clearTimeout` in Homey-owned classes.
- Do not add synchronous blocking work to `onInit`, capability listeners, polling callbacks, or Flow listeners.
- Avoid new production dependencies when an existing dependency or small local implementation is sufficient.

## Security and privacy

- Never commit SmartThings tokens, Samsung pairing tokens, npm or GitHub tokens, device identifiers, MAC addresses, IP addresses, captured traffic, populated `env.json`, or diagnostic data identifying a user's home.
- Never log authentication tokens or complete credential-bearing URLs. Redact secrets in diagnostics and fixtures.
- Do not broaden TLS bypasses, network permissions, or remote access behavior without an explicit requirement and explanation.
- Tests must not contact a contributor's TV, Samsung account, Homey, or LAN by default. Mock network and Homey APIs for deterministic unit tests.

## Testing and verification

For setup, documentation, and code changes, run at least:

1. `npm run build`
2. `npm run lint`
3. `npm run test:typecheck`
4. `npm test --ignore-scripts`

Also run `homey app validate --level publish` for changes to manifests, drivers, capabilities, settings, locales, permissions, dependencies, or Flow cards. A full `npm test` performs the normal local test lifecycle when the Homey CLI is available.

- Test-driven development is mandatory for bug fixes. Add a focused regression test first, run it, and confirm that it fails for the expected reason before changing production code. Then make the smallest change that passes the test and refactor only while the suite remains green.
- Every locally testable bug fix must retain its regression test. Prioritize focused coverage for command parsing, delays, model classification, URI construction, validation, lifecycle state, and Flow behavior.
- Do not implement a suspected bug merely because a test can be written to match the proposed behavior. The test must demonstrate a mismatch with established requirements, current manifest/API contracts, deterministic code evidence, or reproducible hardware behavior.
- Do not weaken timing, key-count, delay-range, model-routing, or input validation merely to make a test pass.
- Do not edit unrelated existing tests. Update an existing test only when it is the focused regression test for the selected issue or when the established contract has intentionally changed.
- Homey and TV hardware behavior cannot be established by compilation or mocks. State exactly which TV family and connection mode were tested on hardware and what remains unverified.
- Never represent the encrypted or legacy drivers as verified unless they were actually exercised on matching hardware.

## Issue and task workflow

- Handle exactly one issue at a time. Finish its evidence review, GitHub issue, branch, TDD cycle, implementation, verification, documentation, atomic commits, and pull request before starting another unrelated issue.
- Start from one task file such as `tasks/community-posts/<issue-slug>.md`. The issue slug is the filename without `.md`.
- Confirm the issue before implementation: either reproduce it with a focused failing test or document evidence that makes the defect certain. If the report remains ambiguous or depends on unavailable hardware, stop at investigation; do not implement a speculative fix.
- Create a GitHub issue before writing the fix. Include the task summary, community source links, expected and actual behavior, reproduction or certainty evidence, intended regression test, affected maintained driver, and hardware limitations. Record the GitHub issue number or URL in the task file.
- Create a dedicated branch from the intended base branch named `fix/<issue-slug>`. For example, `tasks/community-posts/power-state-polling-stalls.md` uses `fix/power-state-polling-stalls`.
- Use mandatory red-green-refactor TDD: commit or otherwise preserve evidence of the focused test failing for the expected reason, make the smallest production change that makes it pass, then refactor only with all relevant tests green.
- Keep the branch and pull request limited to the single linked GitHub issue. Do not combine another task, opportunistic cleanup, dependency update, formatting sweep, or protocol refactor.
- Use atomic commits. Each commit must contain one coherent change and its directly required tests and documentation. Keep independently useful preparation, refactoring, tooling, formatting, CI, and behavior changes in separate commits.
- Commit only after the relevant focused and repository checks pass. Push later atomic commits for the same issue to the same branch and pull request.
- Open one pull request for the issue and link it with `Fixes #<issue-number>` or `Closes #<issue-number>`. Include the task source, failure evidence, behavioral change, regression-test red/green result, verification commands and results, generated-manifest impact, and hardware or retained-driver limitations.
- After the pull request is opened, update the task file with its URL and keep follow-up discussion on the linked GitHub issue or pull request. Do not mark the task complete until the evidence, tests, and scoped fix are present.

## Release workflow

- Prepare a release only when the user explicitly requests a version. Start from an up-to-date default branch and create `release/<version>`.
- Treat `.homeycompose/app.json` as the source of truth for the Homey app version. Update its `version`, add the new version first in `.homeychangelog.json`, and add a matching newest-first section under `README.md` release notes.
- Do not synchronize the unrelated npm package version automatically. Change `package.json` version only when explicitly requested.
- Write user-facing release notes that summarize observable fixes, compatibility changes, and safety-relevant behavior. Do not claim unverified TV-family compatibility.
- Run `npm run format`, `npm run build`, `npm test`, and `npm run lint`. Confirm publish-level Homey validation succeeds, inspect generated `app.json`, and keep its version synchronized with `.homeycompose/app.json`.
- Review the complete diff for unintended generated-manifest or retained-driver changes, then create one atomic release commit.
- Push the release branch and open a pull request against the default branch when requested.
- Do not create a tag, GitHub release, publish to Homey, merge the pull request, or change release state unless the user explicitly requests that action.

## Completion checklist

- The change is scoped to one task and unrelated user changes are preserved.
- A GitHub issue exists with the report sources, evidence, and expected behavior, and the task file links to it.
- The fix branch is named `fix/<issue-slug>` and the pull request addresses only that issue and links it with a closing keyword.
- A focused regression test was observed failing for the expected reason before the fix and passes afterward, or the documented certainty evidence explains why automated reproduction is impossible.
- Only the maintained Samsung driver was changed unless retained-driver work was explicitly requested.
- Generated `app.json` was not edited directly and was inspected after validation.
- Flow metadata, translations, settings, capabilities, and runtime registrations remain synchronized.
- Build, formatting, lint, type-check, existing tests, and relevant Homey validation results are reported.
- Hardware-tested and unverified behavior are clearly distinguished.
- No credentials, local network details, generated build output, dependency directories, or reference symlinks were committed.
- Commits are atomic, the pull request contains no unrelated work, and release actions remain within the user's explicit authorization.
