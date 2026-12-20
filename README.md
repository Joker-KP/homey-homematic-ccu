# HomeMatic

A local Homey SDK 3 app for HomeMatic IP sensors connected to a CCU3 running
[CCU-Jack](https://github.com/mdzio/ccu-jack).

- App ID: `com.homematic.ccu`
- App name: **HomeMatic**
- Minimum Homey version: **12.2.0** (as in the reference project)
- Platform: **Homey Pro / local**
- License: **GPL-3.0-only**; see [LICENSE](LICENSE)

## Current status

Version 0.1.0 is a buildable foundation. It includes the app entry point,
Homey Compose manifests, four driver placeholders, shared driver/device classes,
English and Polish messages, and reused reference graphics and capability metadata.

Pairing reports that CCU-Jack integration is not implemented. No network
connections, polling, device updates or custom Flow cards run in this version.
The drivers reserve the capability definitions for later implementation; their
presence does not mean that these devices can already be paired.

## Planned device support

The functionality target is the four models in `reference/`:

| Model | Sensor capabilities to implement |
| --- | --- |
| HmIP-SLO | Current, average, lowest and highest luminance |
| HmIP-SRH | Window handle state (closed, tilted, open) and tamper alarm |
| HmIP-STHO-A | Temperature and humidity |
| HmIP-SWDM-2 | Open/closed contact |

All four also expose battery level and signal strength in their manifests.
Reference window handle Flow behavior and availability handling are planned too.
The custom `homematic_rhs_state` values stay `"0"` = closed, `"1"` = tilted,
`"2"` = open.

## Communication direction

Use CCU-Jack's MQTT server for device datapoint notifications and its VEAP REST
API for discovery and setup. MQTT delivers changes when CCU-Jack receives them
from the CCU; actual latency still depends on the device and CCU. The app should
apply received state changes without polling or synthesizing intermediate states.

Initial/retained values establish the current state without firing change Flows.
Reconnects must restore subscriptions and availability without replaying old
changes as new physical events. See [the architecture plan](docs/ARCHITECTURE.md)
and the [CCU-Jack MQTT documentation](https://github.com/mdzio/ccu-jack/wiki/MQTT-Server).

## Development

Use Node.js **24 or newer** for the current Homey CLI. The app source uses CommonJS
JavaScript and targets a Node.js 22-compatible runtime. Homey supplies the `homey`
module when running the app; do not install the CLI as an app runtime dependency.

```sh
npm install --global homey
npm ci
npm run lint
npm run build
npm run validate
npm run validate:publish
```

`npm run build` invokes `homey app build` and writes `.homeybuild/`. Homey Compose
also regenerates the root `app.json`; keep that file in version control. Edit
`.homeycompose/app.json` and `drivers/*/driver.compose.json` as the manifest sources.
The generated build excludes `reference/`, development tools and local secrets.

To run the scaffold on your Homey, use `npm start` (`homey app run`). This needs
a Homey developer account and any Docker setup required by the CLI. Running the
scaffold currently demonstrates initialization and the unavailable pairing message.
No CCU3 configuration is required until communication is implemented.

## Layout

```text
.homeycompose/         App metadata and custom capability definitions
app.json              Generated Homey manifest
app.js                App lifecycle entry point
assets/               App icon and store images
drivers/              HmIP-SLO, HmIP-SRH, HmIP-STHO-A and HmIP-SWDM-2
lib/                  Shared driver/device skeletons; future CCU-Jack transport
locales/              English and Polish application messages
docs/                 Architecture and incremental implementation plan
reference/            Original project; excluded from app builds and Git
```

## Next increments

1. CCU-Jack connection configuration, VEAP discovery, and shared MQTT connection
   lifecycle, including authentication and reconnect handling.
2. Pair and update one sensor model end to end using real CCU-Jack fixtures.
3. Implement the remaining models, battery/signal information and availability.
4. Restore the reference custom Flow behavior and verify on Homey and CCU3.

See [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md) for development
guidance. See [NOTICE](NOTICE) for reference asset provenance and modification notes.
