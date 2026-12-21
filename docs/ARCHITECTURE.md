# CCU-Jack integration

HmIP-SRH, HmIP-SLO and HmIP-STHO-A are implemented. HmIP-SWDM-2 remains a placeholder.

## Data path

```text
HmIP-SRH/SLO/STHO-A -> CCU3 -> CCU-Jack MQTT -> one connection per saved CCU
                                            -> per-device update queue
                                            -> native capabilities -> custom Flows
                                            -> live app settings value table

Pairing/reconnection -> VEAP REST -> inventory / metadata / initial snapshot
```

`lib/ccu-jack/veap.js` uses CCU-Jack 2.4+'s `~query` service to find inventory
and datapoint metadata for HmIP-SRH, HmIP-SLO and HmIP-STHO-A. Discovered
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
`lib/srh-state.js` validates the handle enum; `lib/slo-state.js` validates four
nonnegative finite illuminance readings, voltage and status enums. It tracks status per datapoint and rejects
older reports within an epoch. Same-timestamp live transitions remain meaningful;
MQTT duplicate packets and same-value reports do not invent changes. A delayed
REST snapshot cannot overwrite equally new or newer MQTT values.

Retained values and REST snapshots establish state without custom change Flows.
The first live report for each measurement without a valid baseline also establishes state. Only a
later live transition while the device is available can trigger a custom card. SLO status changes/recovery do not trigger measurement cards.
On reconnect, old capabilities remain last-known values until fresh initialization;
the diagnostics page marks stale rows. No missed transitions are synthesized.

`lib/ccu-jack/device.js` shares the lifecycle for all three models and serializes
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

Native read-only capabilities show handle position, four illuminance values or
outdoor temperature and humidity, estimated battery, low battery, voltage and device RSSI; SRH also shows tamper.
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
measurement IDs, so drivers cannot pair each other's devices. All three have
the same connection editor view. Connection checks count all supported models.

`lib/stho-state.js` validates HmIP-STHO-A temperature (−20 to +55 °C), humidity
(0–99%) and optional voltage (0–5 V), with strict metadata types and per-channel
status gating. Both climate readings and all discovered health datapoints must
be valid for availability. An unusable reading clears only its own capability;
optional absent datapoints stay unknown. Two AA cells use the reference 2.4–3.0 V
battery estimate, capped at 10% when `LOW_BAT` is true. Other discovered values
such as `TEMPERATURE_OUT_OF_RANGE` are exposed through diagnostics. It uses
Homey's built-in capability Flow cards and adds no custom triggers. Repeated
values skip capability writes; Homey controls built-in card behavior during
initialization, retained updates and recovery.

The browser gets one snapshot via the authenticated app API and subsequent values
through Homey realtime events, without polling. The legacy `srh_device` and
`srh_removed` event names serve all three models; diagnostics include the model ID. Values/names are rendered as text.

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

## Sources and next models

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
