# Development guide

## Scope

HomeMatic CCU (`com.homematic.ccu`) is a local Homey SDK 3 app for CCU3 devices
through CCU-Jack. The minimum Homey version is 12.2.0. Use CommonJS JavaScript,
two-space indentation, single quotes and semicolons. Use Node.js 24+ for the
current Homey CLI and keep app code compatible with the target Homey runtime.

HmIP-SRH, HmIP-SLO, HmIP-STHO-A, HmIP-SWDM-2, HmIP-PS-2, HmIP-SCI and HmIP-WRC6
are implemented through CCU-Jack:
discovery/pairing, MQTT updates, native values and a complete datapoint view.
SRH has six custom Flow cards; SLO has four illuminance-change triggers; STHO-A
uses Homey's standard temperature and humidity Flow cards. SWDM-2 has a contact
change trigger that preserves each received live edge, including rapid Boolean
changes with identical timestamps. PS-2 uses Homey's standard on/off actions,
read-only relay feedback and explicit VEAP writes to the first writable virtual
STATE channel selected from metadata. SCI uses the shared contact-edge handling
and exposes SABOTAGE as an independent tamper alarm. WRC6 has six button channels
with short/long press event Flows and optional
long-start/release events; repeated live true actions are separate presses, including
equal timestamps. Retained/snapshot values never trigger button Flows.
Do not implement additional models unless requested. README.md and docs/ARCHITECTURE.md describe current behavior.
The CCU-reported type `HmIP-PS-2 9YM` is an alias of the existing `HmIP-PS-2`
driver; preserve that driver ID and the connection-ID/serial device identity.

## Source map

- `.homeycompose/app.json`: app manifest source.
- `.homeycompose/capabilities/`: custom `homematic_rhs_state` definition.
- `drivers/<model>/driver.compose.json`: model metadata and capability contracts.
- `drivers/<model>/driver.js`, `device.js`: model entry points.
- `lib/driver.js`, `lib/device.js`: unused legacy placeholder classes.
- `lib/ccu-jack/`: configuration, VEAP requests, shared MQTT connections.
- `lib/datapoint-state.js`: shared process-value validation, health and diagnostics.
- `lib/contact-state.js`: shared SWDM-2/SCI contact validation and edge handling.
- `drivers/<model>/state.js`: validated model state and conversions.
- `lib/ccu-jack/{device,pair}.js`: shared device lifecycle and pairing handlers.
- `app.js`, `api.js`: connection ownership and authenticated settings API.
- `settings/`: connection editor and realtime datapoint view.
- `test/`: synthetic protocol fixtures, Homey doubles, broker and UI tests.
- `test/drivers/<model>/state.test.js`: model state suites, mirroring driver folders.
- `locales/`: English and Polish messages; keep keys aligned.
- `assets/` and `drivers/*/assets/`: app and device graphics.

Edit Compose sources, then run Homey tooling to regenerate the tracked root
`app.json`. Do not hand-edit `app.json`, `.homeybuild/` or `node_modules/`.

## Device icons

For icons needed by additional requested device types, use the
[homey-matic driver catalog](https://github.com/LRuesink-WebArray/homey-matic/tree/master/drivers).
Choose assets for the matching physical model and verify their license and author
notices before copying. Record the exact source file URL and commit, when available,
in NOTICE for any newly reused material. Download assets during development and
bundle them in the app. Keep existing graphics unchanged unless requested.

## Communication requirements for future work

- Receive device datapoints through CCU-Jack MQTT subscriptions.
- Use VEAP REST for inventory, metadata and explicit state initialization.
- Never include INSTALL_TEST in automatic REST snapshots, even if marked readable.
  Keep its MQTT subscription and diagnostic entry; skip ACTION and explicitly
  non-readable datapoints in snapshots as well.
- For PS-2 on/off actions, validate the individual VEAP write result and await
  matching relay feedback. Reject offline/obsolete commands and never replay
  them after an outage or connection change.
- Use bounded, user-initiated eQ-3 UDP discovery only to locate CCU3 controllers.
  Treat replies as connection suggestions; validate REST/MQTT access before saving.
  Do not bring back XML-API polling, LAST_CHANGE variables or inferred Boolean
  toggles. Discovery must not send credentials or automatically replace endpoints.
- Preserve driver and capability IDs, including handle state strings `"0"`,
  `"1"`, `"2"`. This new app ID does not automatically migrate existing devices.
- Preserve every received live contact edge in arrival order, including false and
  equal-timestamp changes. Do not debounce or coalesce device updates.
- Distinguish initial/retained state from live changes; avoid false startup and
  reconnect Flow triggers. Repeated same-value reports are not physical changes.
- Do not promise event delivery during an outage without verifying the actual
  CCU-Jack session and broker behavior.
- Share connections per CCU. Bound requests, handle rejected promises, reconnect
  with backoff, and clean up clients/listeners when no longer needed.
- Validate payloads before capability conversion. Keep broker connectivity,
  device reachability and explicit device fault states distinct.
- Keep credentials out of logs, fixtures, committed files and manifest defaults.
  Use established client libraries and retain TLS certificate verification.

## Verification

```sh
npm ci
npm run lint
npm test
npm run build
npm run validate
npm run validate:publish
```

Check `.homeybuild/` contains the app and seven drivers but no development files or
local configuration. Homey build/validation regenerates `app.json` and
`.homeybuild/`; avoid those commands for a read-only review.

Run the fixture suite when changing transport, conversion, availability, UI or
Flow behavior. Tests bind only to localhost. Cover
invalid payloads, duplicate reports, retained values, reconnects and outages.
Hardware testing needs an explicit target Homey and CCU3. Never use
`homey app run --clean` unless deleting app data and paired devices is requested.

Report which checks ran and any limitations. Inspect the final diff/status when
Git metadata is available. Preserve the GPLv3 license and update NOTICE when
reusing third-party code or assets.
