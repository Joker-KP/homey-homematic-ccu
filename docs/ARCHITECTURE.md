# CCU-Jack integration

All four drivers, HmIP-SRH, HmIP-SLO, HmIP-STHO-A and HmIP-SWDM-2, are implemented.

## Data path

```text
HmIP-SRH/SLO/STHO-A/SWDM-2 -> CCU3 -> CCU-Jack MQTT -> one connection per saved CCU
                                                   -> per-device update queue
                                                   -> native capabilities -> custom Flows
                                                   -> live app settings value table

Pairing/reconnection -> VEAP REST -> inventory / metadata / initial snapshot
```

`lib/ccu-jack/veap.js` uses CCU-Jack 2.4+'s `~query` service to find inventory
and datapoint metadata for all four supported models. Discovered
`mqttStatusTopic` values determine subscriptions; channel numbers are not assumed. Pairing stores metadata and a
stable saved-connection ID plus sensor serial, without credentials.

`lib/ccu-jack/connection.js` uses MQTT.js with MQTT 3.1.1, clean sessions and QoS 1
subscriptions. A connection is shared by devices on the same saved CCU. On every
connect, each device starts a new initialization epoch, subscribes to its topics
and reads a VEAP `~exgdata` snapshot. That read is a one-off resynchronization,
not a polling loop. Requests have a full-operation timeout and response size limit.

Disconnected clients retry with exponential delay from 1 to 30 seconds; the delay
resets after a stable connection. Subscription/resynchronization errors also
reconnect. Removing the last device stops its client and pending retry. App
shutdown and connection edits dispose of old clients. Generation checks discard
queued messages belonging to a replaced or deleted device connection.

## State and events

`lib/datapoint-state.js` validates process values, numeric timestamps, quality,
Boolean and numeric types, and shares health, epoch and diagnostics handling.
`drivers/HmIP-SRH/state.js` validates the handle enum; `drivers/HmIP-SLO/state.js` validates four
nonnegative finite illuminance readings, voltage and status enums. It tracks status per datapoint and rejects
older reports within an epoch. Same-timestamp live transitions remain meaningful;
MQTT duplicate packets and same-value reports do not invent changes. A delayed
REST snapshot cannot overwrite equally new or newer MQTT values.

Retained values and REST snapshots establish state without custom change Flows.
The first live report for each measurement without a valid baseline also establishes state. Only a
later live transition while the device is available can trigger a custom card. SLO status changes/recovery do not trigger measurement cards.
On reconnect, old capabilities remain last-known values until fresh initialization;
the diagnostics page marks stale rows. No missed transitions are synthesized.

`lib/ccu-jack/device.js` shares the lifecycle for all four models and serializes
capability writes, availability changes and Flow triggers. Custom triggers see the updated state and availability. Standard capability cards
are controlled by Homey and have Homey's own initialization semantics.

Explicit `UNREACH` and `ERROR_CODE` faults remain distinct from MQTT connectivity
and missing/invalid process state. Health datapoints present in metadata must be
initialized before availability. No quiet-time timeout is applied to sensors.
There is no independent CCU heartbeat: correctness depends on CCU-Jack reporting
device health and notifications. Device fault messages include the validated
`ERROR_CODE`; diagnostic snapshots and realtime updates carry it for the settings
status message as well.

## UI and configuration

Native read-only capabilities show handle position, four illuminance values,
outdoor temperature and humidity, or contact state, plus estimated battery,
low battery, voltage and device RSSI. SRH and SWDM-2 also show optional tamper.
SLO retains all four `measure_luminance.*` IDs and uses the reference two-AA-cell
2.4–3.0 V battery estimate, rather than SRH's one-cell range. Discovered measurement
status flags must be normal (0); unknown/overflow and invalid process values clear
the corresponding SLO capability to null. A status is matched to its measurement's
channel. At least one valid illuminance reading is required for SLO availability,
so firmware that leaves current illumination unknown can still expose statistics.
Absent optional health/status metadata does not block operation. No statistics
are calculated locally. App settings show every discovered status
datapoint, including `RSSI_PEER` for reference. Device initialization removes the former
`measure_signal_strength.ccu` capability from existing paired sensors.
Pairing uses `lib/ccu-jack/pair.js` with an explicit model filter and required
measurement IDs, so drivers cannot pair each other's devices. All four have
the same connection editor view. Connection checks count all supported models.

`drivers/HmIP-STHO-A/state.js` validates HmIP-STHO-A temperature (−20 to +55 °C), humidity
(0–99%) and optional voltage (0–5 V), with strict metadata types and per-channel
status gating. Both climate readings and all discovered health datapoints must
be valid for availability. An unusable reading clears only its own capability;
optional absent datapoints stay unknown. Two AA cells use the reference 2.4–3.0 V
battery estimate, capped at 10% when `LOW_BAT` is true. Other discovered values
such as `TEMPERATURE_OUT_OF_RANGE` are exposed through diagnostics. It uses
Homey's built-in capability Flow cards and adds no custom triggers. Repeated
values skip capability writes; Homey controls built-in card behavior during
initialization, retained updates and recovery.

`drivers/HmIP-SWDM-2/state.js` validates the magnetic contact's metadata-typed `STATE`:
Booleans are used directly; numeric ENUM/INTEGER 0 (closed) and 1 (open) become
false/true. Other values and bad process quality clear `alarm_contact` to unknown.
Contact state and discovered health points are required for availability. Two AAA
cells use the reference 2.4–3.0 V estimate, with low battery capped at 10%; optional
voltage status gates the matching channel. Optional `SABOTAGE` maps to tamper.
Every discovered datapoint remains visible in diagnostics.

Live contact reports are never debounced, batched, sorted or collapsed into a final
value. The shared per-device promise queue validates and applies each report,
awaits capability writes and the custom trigger, then proceeds to the next report.
Equal-timestamp changes remain valid: false → true → false → true emits three
transitions even with pending Homey writes or triggers. A closing event is Boolean
false, so change handling explicitly tests against null rather than truthiness.
Initial values, retained reports, REST snapshots and unavailable/invalid-state
recovery do not create custom physical transitions. A delayed equal-timestamp REST
snapshot cannot overwrite a newer MQTT contact edge.

The MQTT `DUP` flag can mark the first delivery seen by this client. The transport
therefore checks the packet ID and a topic/payload fingerprint before dropping a
retransmission. The map is scoped to a client and bounded by MQTT's 1–65535 packet
ID range; new reports may reuse IDs or repeat an earlier value/timestamp pair.
No device state is inferred from packet timestamps or repeated Boolean reports.
These are live delivery guarantees within an initialized, available epoch, not a
physical pulse detector or an outage history. Sensor/CCU notification settings and
any transmission delay/debounce need verification on actual hardware.

The browser gets one snapshot via the authenticated app API and subsequent values
through Homey realtime events, without polling. The legacy `srh_device` and
`srh_removed` event names serve all four models; diagnostics include the model ID. Values/names are rendered as text.

Saved CCU configurations use random persistent IDs. Secrets reside only in app
settings and are redacted from configuration API responses and pairing results.
HTTP Basic and MQTT authentication use the same CCU-Jack account. Optional PEM CA
certificates support local certificate trust without disabling TLS verification.
HTTP/MQTT plaintext is possible only through explicitly entered plaintext URLs.
Errors exposed to users/logs are bounded messages without payloads or credentials.

## Flow contracts

The reference custom IDs are retained:

- Device trigger `HmIP-SRH-changed` and condition `HmIP-SRH-state-is`.
- Global trigger `HmIP-SRH-changed-generic`.
- Conditions `HmIP-SRH-all-same`, `HmIP-SRH-any-have-state`,
  `HmIP-SRH-any-is-unavailable`.

State IDs stay `"0"` closed, `"1"` tilted, `"2"` open. The generic trigger retains
raw string `state` and `device` tags and adds `state_label` and `device_serial`.
Unlike the reference's vacuous empty-set result, all-windows conditions require
at least one device. State conditions require availability to avoid using stale
values from offline devices.

SLO adds device triggers `HmIP-SLO-{current,average,lowest,highest}-changed` with a
numeric `luminance` tag in lux. Only live measurement changes from valid baselines
while available trigger these cards; initial values, retained reports, snapshots,
status recovery and duplicates do not. Standard capability cards are managed by
Homey and do not share these custom initialization guarantees.

SWDM-2 adds `HmIP-SWDM-2-changed`, a device trigger with a Boolean `state` tag:
true is open and false is closed. It fires for each validated live edge after
updating the native `alarm_contact` capability and availability. Use the event tag
for the transition value; standard capability cards remain controlled by Homey.

## Sources and next models

- [HmIP-SWDM-2 manufacturer specifications](https://homematic-ip.com/en/product/windowdoor-contact-magnet)
- [CCU-Jack datatype mapping](https://github.com/mdzio/ccu-jack/wiki/CCU-Datentypen)
- [HmIP-STHO-A manufacturer specifications](https://homematic-ip.com/en/product/temperature-and-humidity-sensor-outdoor-anthracite)
- [STHO-A datapoint/status examples](https://forum.fhem.de/index.php?topic=97923.0)
- [HmIP-SLO manufacturer datasheet](https://homematic-ip.com/sites/default/files/downloads/hmip-slo-151566a0-datasheet.pdf)
- [SLO datapoint and status examples](https://forum.fhem.de/index.php?topic=107077.330)
- [SLO current reading firmware report](https://github.com/OpenCCU/OpenCCU/issues/3453)
- [CCU-Jack MQTT](https://github.com/mdzio/ccu-jack/wiki/MQTT-Server)
- [VEAP services](https://github.com/mdzio/ccu-jack/wiki/VEAP-Dienste)
- [CCU-Jack device metadata source](https://github.com/mdzio/ccu-jack/blob/master/vmodel/device.go)
- [Homey custom views](https://apps.developer.homey.app/advanced/custom-views)
- [Homey app API/realtime](https://apps.developer.homey.app/advanced/web-api)

Add other model-specific mappings and tests in separate increments. Do not restore
XML-API polling, the old UDP discovery protocol, LAST_CHANGE variables or inferred
Boolean inversions. Existing devices from the differently named reference app
need new pairing; no migration is implemented.
