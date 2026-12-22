# HomeMatic CCU

HomeMatic devices through [CCU-Jack](https://github.com/mdzio/ccu-jack).
A local Homey SDK 3 app for devices connected to a CCU3.

- App ID: `com.homematic.ccu`; name: **HomeMatic CCU**
- Homey **12.2.0+**, local platform
- CCU-Jack **2.4+**, with its REST API and MQTT server accessible from Homey
- License: **GPL-3.0-only**; see [LICENSE](LICENSE) and [NOTICE](NOTICE)

## Device support

**HmIP-SRH is implemented:** discovery, pairing, live updates, native sensor values,
a view of all discovered device datapoints, and six custom Flow cards.
**HmIP-SLO is implemented:** discovery, pairing, four illuminance readings, battery,
voltage, signal strength, a complete datapoint view and four custom Flow cards.
**HmIP-STHO-A is implemented:** discovery, pairing, temperature, humidity, battery,
voltage, signal strength and a complete datapoint view.
**HmIP-SWDM-2 is implemented:** discovery, pairing, contact state, battery, voltage,
signal strength, a complete datapoint view and a contact-change Flow card.
**HmIP-PS-2 is implemented:** discovery, pairing, on/off control and relay feedback,
signal strength, device temperature, overheating alarm and a complete datapoint view.
**HmIP-SCI is implemented:** discovery, pairing, contact state, tamper alarm,
battery, voltage, low-battery alarm, signal, diagnostics and a contact-change Flow.
**HmIP-WRC6 is implemented:** discovery, pairing, six-button short/long press events,
optional long-start/release events, battery, voltage, signal strength and full diagnostics.
All seven models use the same saved CCU-Jack connections.

CCUs may report an HmIP-PS-2 as **HmIP-PS-2 9YM**. Both device types are
discovered by the **HmIP-PS-2** driver and share the same capabilities and control.

Device updates arrive through MQTT. REST is used for discovery and a current-value
snapshot on connection/reconnection, and explicit plug switching commands; there is no state polling or LAST_CHANGE
system-variable workaround. Live latency depends on the sensor, CCU and CCU-Jack.

After the initial MQTT connection and every reconnect, automatic REST snapshots
wait **120 seconds by default** to give the CCU time to finish starting. In app
settings, select a saved CCU connection and set **Recovery wait (seconds)** to a
whole number from **0 to 3600**, then choose **Test and save**. Zero disables the
wait. Existing connections keep the two-minute default until changed. MQTT subscriptions
and retained/live updates start immediately, so devices with sufficient valid MQTT
data can become available during this grace period. Each saved CCU connection
reads one device snapshot at a time, leaving at least **one second after completion**
before the next read. Devices added during recovery share the remaining grace;
an individual device's UNREACH report does not restart it. User-initiated discovery
and valid plug commands are not delayed by this snapshot queue. The snapshot
contents and the existing reconnect-on-initialization-failure behavior are unchanged.

Use **Sync now** in the saved connection editor to skip the current wait and
refresh its paired devices. It also works after recovery has finished. Pending
reads are reused and devices are still read one at a time with the one-second
spacing. The button uses saved settings, leaves unsaved edits alone and requires
an active MQTT connection. It does not write device state or trigger button/contact
Flows. If the connection drops, the request is cancelled; the next connection
starts its configured recovery wait again. Check **Live devices** for results.

Automatic state snapshots exclude `INSTALL_TEST`: reading its uninitialized value
can provoke a radio query and a communication fault on a sleeping HmIP device.
Button event datapoints (`PRESS_*`), action datapoints and datapoints without read permission are also excluded from
REST snapshots. All remain subscribed through MQTT and visible in diagnostics;
their values stay unknown or stale until received. This applies to new and already
paired devices, including reconnects. Existing CCU communication faults still need
a successful device transmission to clear normally.

## Connect and pair a device

1. Install CCU-Jack on the CCU3 and pair the device with the CCU as usual.
2. In Homey, choose **Add Device → HomeMatic CCU → HmIP-SRH**, **HmIP-SLO**,
   **HmIP-STHO-A**, **HmIP-SWDM-2**, **HmIP-PS-2**, **HmIP-SCI** or **HmIP-WRC6**.
3. Select a saved connection to display its saved settings read-only. Its stored
   password is reused automatically; choose **Discover devices** without re-entering
   connection details. Edit saved connections in the app settings.
   For a new connection, choose **Add a connection…**, then **Find CCUs**, select your
   CCU3 and choose **Use selected CCU** to fill suggested CCU-Jack REST and MQTT URLs.
   You can also enter the URLs manually.
   Typical TLS endpoints are `https://ccu3.local:2122` and
   `mqtts://ccu3.local:8883`. Replace the host with your CCU3's reachable address.
4. For a new connection with authentication enabled, enter a **CCU-Jack** username and password with
   access to device metadata/process values and the device MQTT status topics.
   The same account is used for both endpoints. These are not necessarily your
   CCU WebUI credentials.
   For HmIP-PS-2 control, this account also needs permission to write its switch `STATE` datapoint.
5. For CCU-Jack's generated certificates, paste its **CA certificate**
   (`cacert.pem`) into the CA field and use a host/IP covered by the server
   certificate. Certificate verification remains enabled. Do not paste a private key.
6. Choose **Discover devices**, select the discovered devices for that model and add them.

You can also configure connections first in **HomeMatic CCU app settings → CCU connections**. Saving
checks REST and MQTT access before storing the connection. HTTP on port 2121 and
MQTT on port 1883 are supported when you explicitly choose `http://` and `mqtt://`.
Connection credentials stay in Homey's app settings and are not copied into device
identities, pairing results, diagnostic responses or logs.

Saved connections can be edited in app settings; the password stays unchanged when
its field is left blank. A separate checkbox clears it. Editing a connection
reconnects its devices without changing their identities. Remove its paired
sensors before deleting a connection. Different CCUs use separate saved identities
and shared connections; changing an endpoint should point to the same CCU.

**Find CCUs** searches for five seconds using eQ-3 UDP discovery on the local
IPv4 network (destination port 43439). It lists CCU3 type, serial and address;
finding a controller does not verify that CCU-Jack is installed or accessible.
The suggested HTTPS/MQTTS ports remain editable. Authentication and CA trust are
still configured separately, and the selected hostname or IP must be covered by
the server certificate. The search sends no credentials and never saves or changes
a live connection. Broadcasts generally do not cross routers/VLANs; manual entry
remains available when discovery is blocked by the network or CCU firewall.

In app settings, select a saved connection and choose **Rediscover CCU**. The
search matches its saved CCU serial. Choose **Use selected CCU**, check the URLs,
then **Test and save** to apply the address change using the existing connection
ID and paired devices. Schemes, custom ports and REST paths are preserved; an MQTT
broker on another host keeps its address. Credentials and the CA certificate stay
in the form. Older connections without a saved CCU serial show **Find CCUs**;
select the correct controller once and save to associate its serial. Discovery
serials are network claims, not authenticated identity, and conflicting addresses
for the same serial are rejected. There is no automatic background address repair.

## Values and availability

The HmIP-SRH device view exposes these read-only sensor capabilities:

| CCU datapoint | Homey value |
| --- | --- |
| `STATE` | Closed (`"0"`), tilted (`"1"`), open (`"2"`) |
| `OPERATING_VOLTAGE` | Battery voltage and estimated battery percentage |
| `LOW_BAT` | Low-battery alarm; constrains the battery estimate |
| `RSSI_DEVICE` | Device signal strength in dBm |
| `SABOTAGE` | Tamper alarm |

Battery percentage is an estimate using a 1.0–1.5 V range, not a
percentage reported by the sensor. Missing optional readings are not filled with
invented defaults.

The HmIP-SLO device view exposes these read-only values. Existing luminance
capability IDs are preserved; the measurements are illuminance in lux.

| CCU datapoint | Homey capability |
| --- | --- |
| `CURRENT_ILLUMINATION` | `measure_luminance.current` |
| `AVERAGE_ILLUMINATION` | `measure_luminance.average` |
| `LOWEST_ILLUMINATION` | `measure_luminance.lowest` |
| `HIGHEST_ILLUMINATION` | `measure_luminance.highest` |
| `OPERATING_VOLTAGE` | `measure_voltage` and estimated `measure_battery` |
| `LOW_BAT` | `alarm_battery`; constrains the battery estimate |
| `RSSI_DEVICE` | `measure_signal_strength` in dBm |

SLO battery percentage uses a **2.4–3.0 V** estimate for its two AA cells, mapping
20–100% and clamping to 0–100%. Low battery caps it at 10%. This is an estimate,
not a sensor-reported percentage. Zero lux is a valid reading.

Discovered `*_ILLUMINATION_STATUS` and `OPERATING_VOLTAGE_STATUS` datapoints gate
their matching readings: only status 0 (normal) is usable. Missing/uninitialized,
unknown, overflow, invalid values and bad CCU-Jack process quality clear the affected
SLO capability to unknown. Optional datapoints absent from metadata stay unknown.
At least one valid illuminance reading plus the shared health checks below are
required for availability; an unavailable current reading does not hide usable
average/minimum/maximum values. Statistics come directly from the sensor; the app
does not calculate its own averages or extrema. Some SLO firmware/configurations
report statistics cyclically without updating the current reading; check actual
values and notifications in CCU-Jack rather than assuming a reporting interval.

The HmIP-STHO-A outdoor sensor exposes these read-only values:

| CCU datapoint | Homey capability |
| --- | --- |
| `ACTUAL_TEMPERATURE` | `measure_temperature` in °C |
| `HUMIDITY` | `measure_humidity` in % |
| `OPERATING_VOLTAGE` | `measure_voltage` and estimated `measure_battery` |
| `LOW_BAT` | `alarm_battery`; constrains the battery estimate |
| `RSSI_DEVICE` | `measure_signal_strength` in dBm |

STHO-A uses the same two-AA-cell **2.4–3.0 V** battery estimate as SLO, with
low battery capped at 10%. Temperature accepts finite values in the manufacturer's
**−20 to +55 °C** measuring range; humidity accepts **0–99%**. Zero and negative
temperatures are valid. Metadata types are respected; integer humidity datapoints
reject fractional reports. Discovered `ACTUAL_TEMPERATURE_STATUS`, `HUMIDITY_STATUS`
and `OPERATING_VOLTAGE_STATUS` gate only their matching channel's reading, with
status 0 required. Invalid values, bad process quality or unusable statuses clear
the affected capability to unknown. Availability requires both climate readings
and the shared health checks below. Other valid readings stay visible if one
measurement is unusable. Optional battery, voltage, RSSI and absent status datapoints
do not block availability. All other discovered datapoints, including
`TEMPERATURE_OUT_OF_RANGE`, remain visible in app settings.

The HmIP-SWDM-2 magnetic contact exposes these read-only values:

| CCU datapoint | Homey capability |
| --- | --- |
| `STATE` | `alarm_contact`: true = open, false = closed |
| `OPERATING_VOLTAGE` | `measure_voltage` and estimated `measure_battery` |
| `LOW_BAT` | `alarm_battery`; constrains the battery estimate |
| `RSSI_DEVICE` | `measure_signal_strength` in dBm |

SWDM-2 uses two **AAA** cells and a **2.4–3.0 V** battery estimate,
with low battery capped at 10%. It does not publish `SABOTAGE`, so Homey does not
show a tamper alarm. The obsolete alarm is removed from already paired SWDM-2
devices when the app initializes them. A `BOOL` contact accepts only JSON true/false;
`ENUM` or `INTEGER` metadata accepts only 0 (closed) or 1 (open), converting these
to Homey's Boolean capability. Strings, other numbers and bad process quality
clear the contact to unknown and make the device unavailable. Discovered UNREACH
must be valid; ERROR_CODE follows the shared health rules below. Missing optional
readings remain unknown; voltage status gates only voltage and its battery estimate
on the matching channel.

Every received valid contact transition is queued individually: there is no
app debounce, polling or last-value batching. From a valid closed baseline, a short
**true → false → true** sequence produces three updates, including when all reports
have the **same CCU-Jack timestamp**. Each capability write and custom Flow trigger completes
before the next report is applied. A new MQTT packet is kept even if it carries
the same timestamp and value as an earlier packet in the burst. MQTT `DUP` alone
is not used to discard a report; packet identity and payload are checked first.
Repeated same-value reports do not invent an opposite transition.

These guarantees concern reports delivered to the running app with a valid baseline
and available device. Verify rapid physical operations against CCU-Jack on the
actual sensor/firmware, including any configured transmission delay or debounce.
The app cannot reconstruct pulses that the sensor or CCU does not report, or
recover a history of transitions during an outage from the retained final value.

The HmIP-SCI contact interface exposes these read-only values:

| CCU datapoint | Homey capability |
| --- | --- |
| `STATE` | `alarm_contact`: true = open, false = closed |
| `SABOTAGE` | `alarm_tamper`: true = tamper detected |
| `OPERATING_VOLTAGE` | `measure_voltage` and estimated `measure_battery` |
| `LOW_BAT` | `alarm_battery`; constrains the battery estimate |
| `RSSI_DEVICE` | `measure_signal_strength` in dBm |

SCI connects a conventional wired contact, such as a magnetic contact or glass-break
detector, to the CCU. It uses two **AAA** cells and the same **2.4–3.0 V** battery
estimate, strict metadata-typed contact validation and ordered live-edge handling
described above for SWDM-2. Channels come from CCU-Jack metadata. Numeric `STATE`
0 means closed and 1 means open; Boolean metadata uses false/true directly.
`SABOTAGE` accepts only Booleans. Missing, invalid or bad-quality tamper reports
leave that alarm unknown; tamper is independent of device reachability and does
not block contact updates. Contact and discovered health datapoints determine
availability. Settings show validated contact, tamper and battery values plus
every discovered datapoint. Configure contact polarity, transmission delay and
filtering on the CCU; the app reports the received state without inferring toggles.

The HmIP-WRC6 wall remote exposes `measure_battery` (estimated), `alarm_battery`,
`measure_voltage` and `measure_signal_strength` in dBm. It uses two **AAA** cells
and the same **2.4–3.0 V** battery estimate as SCI. Voltage status gates the matching
channel's reading. The settings summary shows battery, voltage and signal strength;
the datapoint table includes all six buttons and every discovered maintenance value.
Availability depends on broker connectivity and discovered health datapoints, and
does not require pressing a button first.

Button channels are **1: top left, 2: top right, 3: middle left, 4: middle right,
5: bottom left, 6: bottom right**. Pairing requires short and long press event
metadata for every button. Configure button behavior in the CCU; if no events reach
CCU-Jack, check that the corresponding channels are enabled for CCU notifications
(for some configurations, an otherwise empty CCU program referencing the buttons
is necessary). Verify actual behavior on your CCU/firmware.

The HmIP-PS-2 pluggable switch exposes:

| CCU datapoint | Homey capability |
| --- | --- |
| Read-only relay `STATE` (normally channel 2) | `onoff`: actual relay state |
| First writable virtual-channel `STATE` (normally channel 3) | Homey on/off control |
| `RSSI_DEVICE` | `measure_signal_strength` in dBm |
| `ACTUAL_TEMPERATURE`, when discovered | `measure_temperature`, titled Device temperature |
| `ERROR_OVERHEAT`, when discovered | `alarm_heat` and an overheating unavailable reason |

Use the device tile or Homey's standard **Turn on**, **Turn off** and **Toggle** Flow
actions. The app selects separate Boolean feedback and writable command datapoints
using CCU-Jack's `operations` metadata, rather than assuming a channel number.
Other virtual channels remain visible in diagnostics; their state does not replace
the physical relay feedback. Existing CCU channel links and programs still apply,
so another virtual channel can keep the relay on even after an off command.

Commands use one bounded VEAP `PUT /~exgdata` write and check its individual
`writeErrors` result. The action waits up to 10 seconds for matching valid relay
feedback, including time spent waiting for the REST acknowledgement. Requests also
have a 10-second HTTP limit. A rejected, unconfirmed or interrupted command fails
the Homey action. Commands run in order and are never retried automatically;
outages, connection edits, deletion and shutdown invalidate queued commands.
An in-flight command may already have reached the CCU even if its acknowledgement
or confirmation is lost. Inspect the relay state before repeating an action.

The plug has mains power and exposes no battery estimate or measured consumption.
Device temperature is an internal diagnostic, not room temperature. Missing
optional readings remain unknown. Discovered reachability must be valid before the
plug becomes available. Missing overheating/overload reports and reports of
`{ "v": false, "s": 100 }` remain unknown without blocking otherwise valid relay
feedback and reachability; their timestamp may be zero or nonzero. This also applies
while the automatic REST snapshot is waiting for its recovery grace period.
Malformed and other bad-quality alarm reports still block availability.
A confirmed overheating/overload alarm, including
`alarm_heat`, stays active through uncertain reports and MQTT reconnects until
a valid `false` clears it. This memory lasts for the running device instance.
An uninitialized ERROR_CODE follows the shared health rules below. All discovered datapoints appear
in app settings. The bundled HMIP-PS graphics and MIT notice are recorded in NOTICE.

App settings have two tabs, **CCU connections** first and **Live devices** second.
The connection form groups controller details, service URLs and sign-in/certificate
settings; longer instructions are under **Connection help**. Switching tabs keeps
unsaved form entries and live updates. The last selected tab is remembered locally;
connection details and credentials are not stored in browser storage.

Open **HomeMatic CCU app settings → Live devices** for compact cards showing each
device's name, model, availability and validated main readings, plus estimated
battery level for battery-powered sensors. Invalid or unavailable readings show an unknown value rather than
falling back to raw datapoints. Expand **All datapoints** on a card to see **all discovered
status datapoints**, including configuration/update flags, raw voltage status,
reachability and error codes. Each row shows channel/name, value, unit, process
status and the CCU-Jack timestamp. The page receives push updates and marks old
values while disconnected; it does not poll the CCU or Homey. Expanded tables stay
open during updates. This tab lists devices already paired with this Homey app;
use Homey's Add Device screen to discover and add other CCU devices. With no
paired devices, a shortcut opens the connections tab.

`RSSI_PEER` remains visible in app settings for reference, but has no device
capability. Existing paired devices remove the former CCU signal capability
automatically when the app initializes.

MQTT disconnection, missing/invalid state, `UNREACH` and a nonzero `ERROR_CODE`
produce distinct unavailable reasons. Device fault messages include the reported
`ERROR_CODE` directly. Discovered UNREACH must be a valid Boolean. ERROR_CODE may
be unreported, or contain CCU-Jack's uncertain zero `{ "v": 0, "s": 100, "ts": ... }`
(with either a zero or nonzero timestamp),
without blocking otherwise valid state and reachability. This fault status remains
unknown, not healthy; live settings show an amber indicator and an explicit message.
Malformed fault reports and other uncertain/bad-quality fault readings still block
availability. A confirmed nonzero error remains effective through MQTT reconnects
with missing/uncertain-zero fault data until a valid zero code clears it. This memory
lasts for the running device instance, not across app restarts or connection replacement.
The raw datapoint table preserves reported values, labels uncertain quality and
shows unknown zero timestamps as a dash. Optional values are shown only when the
model/firmware exposes them. A quiet sensor is not marked offline merely because
it has not changed recently. Availability depends on CCU-Jack's reported health
and is not an independent CCU heartbeat check.

## Flow cards

| Card | Behavior |
| --- | --- |
| Handle state changed to… | Trigger for one device and a selected handle state |
| Handle state changed | App-wide trigger with state ID, device name, translated state name and serial number tags |
| Window is… | Condition for one available device |
| All windows are… | At least one paired HmIP-SRH exists, and all are available in the selected state |
| Any window is… | At least one available HmIP-SRH has the selected state |
| Any window is unavailable | At least one paired HmIP-SRH is unavailable |

The six custom Flow IDs and `state`/`device` tag contracts remain stable.
The `state` tag is the string `"0"`, `"1"` or `"2"`; `state_label` adds
its translated name. Homey's standard capability cards cover battery, voltage,
signal and tamper alarms.

The all/any cards are **And… conditions**. To run a Flow when the last window
closes, use **When… HomeMatic CCU → Handle state changed** (the app-wide trigger),
**And… All windows are Closed**, then your action. A trigger for one selected
sensor only starts the Flow when that sensor changes. All windows must also be
available: a sensor reporting an error or unreachable status prevents the all-closed
condition from passing, even if its last-known handle position is Closed.

HmIP-SLO adds four device triggers: **Current/Average/Lowest/Highest illuminance
changed**, each with an **Illuminance (lx)** numeric tag (`luminance`). A trigger
requires a validated live value change from a valid baseline while available.
Invalid readings, status recovery and repeated reports do not trigger these cards.
Use Homey's standard numeric capability cards/tags for comparisons. Built-in
capability Flow behavior, including initialization, remains controlled by Homey.

HmIP-STHO-A uses Homey's standard temperature, humidity, battery, voltage and
signal capability cards and tags. It adds no custom Flow cards; built-in card
initialization and recovery behavior remains controlled by Homey. Repeated
same-value reports do not cause repeated capability writes.

HmIP-SWDM-2 and HmIP-SCI each add **Contact state changed**
(`HmIP-SWDM-2-changed` / `HmIP-SCI-changed`) with a Boolean
**Open** tag (`state`): true means opened, false means closed. Use this trigger
when both edges of short contact pulses matter. It fires after the corresponding
capability update, once per validated live transition while available, including
closing transitions. Startup, retained reports, REST snapshots, recovery from
invalid state and unchanged reports establish state without this custom trigger.
Homey's standard contact, battery, voltage and signal cards/tags remain
available; SCI also exposes Homey's standard tamper-alarm cards. Their
initialization and trigger behavior is controlled by Homey.

HmIP-WRC6 adds four device triggers, each with a button selector and a numeric
**Button number** tag:

| Flow ID | Received CCU event |
| --- | --- |
| `HmIP-WRC6-short` | `PRESS_SHORT` |
| `HmIP-WRC6-long` | `PRESS_LONG` (may repeat while held) |
| `HmIP-WRC6-long-start` | `PRESS_LONG_START`, when exposed by firmware |
| `HmIP-WRC6-long-release` | `PRESS_LONG_RELEASE`, when exposed by firmware |

A valid live `true` action triggers its card while the device is available, even
on the first press and when value/timestamp equal the preceding report. This differs
from contact change detection: presses do not need an opposite value between events.
False values, invalid/bad-quality reports, retained values, REST snapshots and proven
MQTT retransmissions do not trigger cards. Delivered events are processed in arrival
order, awaiting each Flow. Long-start/release are never inferred from timers or other
events. Startup/reconnection does not replay the retained last press, and missed
presses during an outage cannot be reconstructed. Hardware/firmware verification
is still required before relying on physical button timing.

HmIP-PS-2 uses Homey's standard `onoff` action, condition and change cards, plus
temperature, signal and heat-alarm cards. It adds no custom Flow cards. MQTT state
updates never invoke switching actions. Homey controls standard-card behavior
during initialization, retained updates and recovery.

Initial values and reconnect snapshots do not trigger the custom sensor-change
cards. Repeated same-value reports do not generate physical transitions. Updates
are applied in order before triggering Flows. Retained MQTT values restore the
latest state; they are not an event history, so transitions during an outage cannot
be recovered. Homey's built-in capability cards follow Homey's own update behavior.

## Development

Use Node.js **24+** for the current Homey CLI. App code uses CommonJS JavaScript
compatible with a Node.js 22 runtime. Homey supplies the `homey` SDK module at
runtime; the CLI is not an app runtime dependency.

```sh
npm install --global homey
npm ci
npm run lint
npm test
npm run build
npm run validate
npm run validate:publish
```

Tests use synthetic CCU-Jack metadata, localhost HTTP and MQTT servers, a Homey
SDK double and a browser DOM. They do not connect to your CCU3. See
[docs/TESTING.md](docs/TESTING.md) for the hardware checklist and current limits.

`npm run build` writes `.homeybuild/` and regenerates the tracked root `app.json`.
Edit `.homeycompose/app.json`, custom capabilities, Flow definitions and
`drivers/*/*.compose.json` as sources. Tests, development tools
and local secrets are excluded from app builds.
Validation also recreates `.homeybuild/`; run `npm run build` last when you want
to keep a complete build artifact with production dependencies.

To run on a selected Homey, use `npm start` (`homey app run`) with the CLI's required
account and Docker setup. Avoid `--clean`, which deletes app data and pairings.

The Homey CLI may emit Node's `DEP0040` warning from its own `whatwg-url`
dependency. A temporary way to hide only that warning is:

```sh
NODE_OPTIONS=--disable-warning=DEP0040 npm run build
```

## Layout

```text
.homeycompose/         App metadata, custom capabilities and global Flow cards
app.json              Generated Homey manifest
app.js / api.js       Shared connection ownership and authenticated app API
assets/               App icon and store artwork
lib/ccu-jack/         Configuration, bounded VEAP requests and MQTT lifecycle
lib/datapoint-state.js Shared process-value validation and health
drivers/<model>/state.js Model-specific validated capability conversion
lib/ccu-jack/{device,pair}.js Shared device lifecycle and pairing handlers
drivers/HmIP-*/       Pairing UI and model capability/Flow contracts
settings/             Connection editor and live datapoint viewer
locales/              English and Polish application messages
test/                 Protocol, device, Flow and UI fixtures/tests
test/drivers/<model>/ Model-specific state tests, mirroring driver folders
docs/                 Architecture and verification notes
```

See [AGENTS.md](AGENTS.md), [CONTRIBUTING.md](CONTRIBUTING.md), and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for implementation guidance. Devices and
Flows paired with a different Homey app ID do not migrate automatically.

For icons for additional requested device types, use the
[homey-matic driver catalog](https://github.com/LRuesink-WebArray/homey-matic/tree/master/drivers).
Check each asset's license and author notices and record its source in NOTICE
before bundling it. Current device icons and product images remain unchanged.
