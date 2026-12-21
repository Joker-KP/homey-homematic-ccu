# CCU-Jack integration

HmIP-SRH is implemented. The other three model drivers remain placeholders.

## Data path

```text
HmIP-SRH -> CCU3 -> CCU-Jack MQTT -> one connection per saved CCU
                                     -> per-device update queue
                                     -> native capabilities -> custom Flows
                                     -> live app settings value table

Pairing/reconnection -> VEAP REST -> inventory / metadata / initial snapshot
```

`lib/ccu-jack/veap.js` uses CCU-Jack 2.4+'s `~query` service to find HmIP-SRH
inventory and datapoint metadata. Discovered `mqttStatusTopic` values determine
subscriptions; channel numbers are not assumed. Pairing stores metadata and a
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

`lib/srh-state.js` validates process values, numeric timestamps, status, Boolean
and numeric types, and the handle enum. It tracks status per datapoint and rejects
older reports within an epoch. Same-timestamp live transitions remain meaningful;
MQTT duplicate packets and same-value reports do not invent changes. A delayed
REST snapshot cannot overwrite equally new or newer MQTT values.

Retained values and REST snapshots establish state without custom change Flows.
The first live handle report without a baseline also establishes state. Only a
later live transition while the device is available can trigger a custom card.
On reconnect, old capabilities remain last-known values until fresh initialization;
the diagnostics page marks stale rows. No missed transitions are synthesized.

The Homey device serializes capability writes, availability changes and Flow
triggers. Both custom triggers see the updated state. Standard capability cards
are controlled by Homey and have Homey's own initialization semantics.

Explicit `UNREACH` and `ERROR_CODE` faults remain distinct from MQTT connectivity
and missing/invalid process state. Health datapoints present in metadata must be
initialized before availability. No quiet-time timeout is applied to sensors.
There is no independent CCU heartbeat: correctness depends on CCU-Jack reporting
device health and notifications. Device fault messages include the validated
`ERROR_CODE`; diagnostic snapshots and realtime updates carry it for the settings
status message as well.

## UI and configuration

Native read-only capabilities show handle position, estimated battery, low battery,
voltage, device RSSI and tamper. App settings show every discovered status
datapoint, including `RSSI_PEER` for reference. Device initialization removes the former
`measure_signal_strength.ccu` capability from existing paired sensors.
The browser gets one snapshot via the authenticated app API and subsequent values
through Homey realtime events, without polling. Values/names are rendered as text.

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

## Sources and next models

- [CCU-Jack MQTT](https://github.com/mdzio/ccu-jack/wiki/MQTT-Server)
- [VEAP services](https://github.com/mdzio/ccu-jack/wiki/VEAP-Dienste)
- [CCU-Jack device metadata source](https://github.com/mdzio/ccu-jack/blob/master/vmodel/device.go)
- [Homey custom views](https://apps.developer.homey.app/advanced/custom-views)
- [Homey app API/realtime](https://apps.developer.homey.app/advanced/web-api)

Add other model-specific mappings and tests in separate increments. Do not restore
XML-API polling, the old UDP discovery protocol, LAST_CHANGE variables or inferred
Boolean inversions. Existing devices from the differently named reference app
need new pairing; no migration is implemented.
