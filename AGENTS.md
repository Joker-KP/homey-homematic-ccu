# Development guide

## Scope

HomeMatic (`com.homematic.ccu`) is a local Homey SDK 3 app for CCU3 devices
through CCU-Jack. The minimum Homey version is 12.2.0. Use CommonJS JavaScript,
two-space indentation, single quotes and semicolons. Use Node.js 24+ for the
current Homey CLI and keep app code compatible with the target Homey runtime.

The current milestone is a buildable scaffold. Pairing is deliberately blocked;
communication, capability updates and custom Flows are future increments. Do not
implement additional milestones unless requested. README.md and
docs/ARCHITECTURE.md describe the target behavior and implementation order.

## Source map

- `.homeycompose/app.json`: app manifest source.
- `.homeycompose/capabilities/`: custom `homematic_rhs_state` definition.
- `drivers/<model>/driver.compose.json`: model metadata and capability contracts.
- `drivers/<model>/driver.js`, `device.js`: entry points using shared base classes.
- `lib/driver.js`, `lib/device.js`: shared placeholder behavior.
- `locales/`: English and Polish messages; keep keys aligned.
- `assets/` and `drivers/*/assets/`: existing reference graphics.
- `reference/`: supplied original project, read for context and leave unchanged.

Edit Compose sources, then run Homey tooling to regenerate the tracked root
`app.json`. Do not hand-edit `app.json`, `.homeybuild/` or `node_modules/`.
Keep `reference/` excluded in both `.gitignore` and `.homeyignore`.

## Communication requirements for future work

- Receive device datapoints through CCU-Jack MQTT subscriptions.
- Use VEAP REST for inventory, metadata and explicit state initialization.
- Do not bring back XML-API polling, LAST_CHANGE variables, inferred Boolean
  toggles, or the reference UDP discovery protocol.
- Preserve driver and capability IDs, including handle state strings `"0"`,
  `"1"`, `"2"`. This new app ID does not automatically migrate existing devices.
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
npm run build
npm run validate
npm run validate:publish
```

Check `.homeybuild/` contains the app and four drivers but no `reference/` or
local configuration. Homey build/validation regenerates `app.json` and
`.homeybuild/`; avoid those commands for a read-only review.

There is no automated behavioral test suite in this scaffold. Add fixture tests
when implementing transport, conversion, availability or Flow behavior. Cover
invalid payloads, duplicate reports, retained values, reconnects and outages.
Hardware testing needs an explicit target Homey and CCU3. Never use
`homey app run --clean` unless deleting app data and paired devices is requested.

Report which checks ran and any limitations. Inspect the final diff/status when
Git metadata is available. Preserve the GPLv3 license and update NOTICE when
reusing additional reference material.
