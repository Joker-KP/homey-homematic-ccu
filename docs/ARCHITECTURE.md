# CCU-Jack integration

All seven drivers, HmIP-SRH, HmIP-SLO, HmIP-STHO-A, HmIP-SWDM-2, HmIP-PS-2, HmIP-SCI and HmIP-WRC6, are implemented.

## Data path

```text
HmIP-SRH/SLO/STHO-A/SWDM-2/PS-2/SCI/WRC6 -> CCU3 -> CCU-Jack MQTT -> one connection per saved CCU
                                                   -> per-device update queue
                                                   -> native capabilities -> custom Flows
                                                   -> live app settings value table

Pairing/reconnection -> VEAP REST -> inventory / metadata / initial snapshot
Homey on/off action -> VEAP REST -> writable virtual STATE -> CCU relay
CCU relay feedback -> MQTT -> native onoff -> action confirmation
```

`lib/ccu-jack/veap.js` uses CCU-Jack 2.4+'s `~query` service to find inventory
and datapoint metadata for all seven supported models. Discovered
`mqttStatusTopic` values determine subscriptions; channel numbers are not assumed. Pairing stores metadata and a
stable saved-connection ID plus sensor serial, without credentials.

Discovery expands the explicit `HmIP-PS-2 9YM` hardware type alias when selecting
`HmIP-PS-2`, including default connection checks. It does not use a prefix match:
other plug models remain excluded. Both types use the existing PS-2 driver and
the same connection-ID/serial identity, with unchanged datapoint validation.

`lib/ccu-jack/connection.js` uses MQTT.js with MQTT 3.1.1, clean sessions and QoS 1
subscriptions. A connection is shared by devices on the same saved CCU. On every
connect, each device starts a new initialization epoch, subscribes to its topics
and queues a VEAP `~exgdata` snapshot. Automatic snapshots wait the saved
`recoveryDelay` (integer seconds, 0–3600; default 120 for new and existing
connections) from each MQTT connect, including the first connection. Subscriptions and retained/live
MQTT delivery remain immediate, allowing availability and confirmed plug commands
before REST initialization when sufficient valid MQTT data is present.

Each shared connection serializes snapshots on one promise queue and leaves at
least one second from the previous read's completion before starting the next.
The queue persists across MQTT epochs so an obsolete in-flight request cannot
overlap the next session's reads. Completion cannot shorten a newer grace deadline.
Disconnect, connection disposal and removal of the waiting device cancel its
timer; queued tasks check the client, epoch and watcher identity before reading
and before delivering results. Requests already sent retain their normal timeout;
stale results are discarded. A device added to an already connected CCU uses the
remaining shared grace and spacing, rather than starting another recovery delay.
Different saved CCUs have independent queues. Individual device UNREACH reports
do not affect this connection-level scheduling.

The authenticated `POST /connections/:id/sync` API requests a manual snapshot of
all paired devices using the existing live connection. It rejects offline CCUs
and connections without paired devices. It returns an accepted device count;
results and later failures follow the usual device diagnostics and reconnect path.
The settings **Sync now** button does not save or apply form drafts.
Manual sync clears only the current recovery grace, preserves the request queue
and one-second spacing, reuses pending per-device reads and coalesces concurrent
requests for the same epoch. Completed devices can be refreshed again after the
batch finishes. It does not restart subscriptions or device initialization and
delivers readings with retained/snapshot flags, preserving stale-data and Flow
suppression rules. Disconnects discard the batch's obsolete work and the next
MQTT epoch restores the configured grace; manual requests are never replayed.

The grace/spacing apply to device snapshots. User-initiated pairing,
inventory and explicit state writes retain their existing behavior. Snapshot
contents and failure handling are unchanged. Each snapshot is a one-off
resynchronization, not a polling loop. Requests have a full-operation timeout and
response size limit. Constructor timing options allow fixtures to shorten delays;
virtual-clock tests cover the production 120-second/one-second defaults.

Snapshots explicitly exclude `INSTALL_TEST`, even when its operations include read
permission. In CCU-Jack 2.14 an uncached read falls back to ReGa `.Value()`; on an
uninitialized INSTALL_TEST that can cause a radio query to a sleeping battery device
and set `UNREACH` ([upstream investigation](https://github.com/OpenCCU/OpenCCU/issues/3290#issuecomment-3877956232)).
Known button event IDs (`PRESS_SHORT`, `PRESS_LONG`, `PRESS_LONG_START`,
`PRESS_LONG_RELEASE`), ACTION points and points whose metadata explicitly lacks
the read bit are also excluded. Older paired metadata without operations still initializes other state
values. Response counts and topic mapping use the filtered read list; an empty list
causes no HTTP request. Filtering happens only at snapshot time, so pairing stores,
MQTT subscriptions and complete diagnostics retain every discovered datapoint.
Excluded values become current only through MQTT reports. Real `UNREACH` remains
part of initialization and availability handling.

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
For measurement/contact drivers, the first live report for each measurement without a valid baseline also establishes state. Only a
later live transition while the device is available can trigger a custom card. SLO status changes/recovery do not trigger measurement cards.
On reconnect, old capabilities remain last-known values until fresh initialization;
the diagnostics page marks stale rows. No missed transitions are synthesized.

`lib/ccu-jack/device.js` shares the lifecycle for all seven models and serializes
capability writes, availability changes and Flow triggers. Custom triggers see the updated state and availability. Standard capability cards
are controlled by Homey and have Homey's own initialization semantics.

Explicit `UNREACH` and `ERROR_CODE` faults remain distinct from MQTT connectivity
and missing/invalid process state. Discovered UNREACH must be initialized and valid.
ERROR_CODE is fault telemetry: an absent report or CCU-Jack's uncertain zero
`{ v: 0, s: 100, ts: ... }`, with any valid timestamp, remains unknown without blocking
otherwise usable devices. Other malformed or unusable error-code reports still
block availability. The last confirmed error code is remembered within the device
state instance across MQTT epochs; missing/uncertain-zero data cannot clear a known
fault. Only a valid zero code clears it. App restarts and connection replacement
create a new state instance. `faultCode()` supplies the confirmed code when a
fault remains active with an unknown current reading. Diagnostics expose
`faultStatusUnknown` independently of availability; settings show an amber
indicator and an English/Polish explanation. Raw uncertain quality stays visible
with its numeric status, while a zero timestamp is displayed as unknown.
No quiet-time timeout is applied to sensors.
There is no independent CCU heartbeat: correctness depends on CCU-Jack reporting
device health and notifications. Device fault messages include the validated
`ERROR_CODE`; diagnostic snapshots and realtime updates carry it for the settings
status message as well.

## UI and configuration

`lib/ccu-jack/discovery.js` provides one shared, user-initiated eQ-3 UDP scan for
all seven pairing screens and the authenticated `POST /discovery` settings API.
The five-second operation binds an ephemeral IPv4 port, broadcasts a numeric-byte
probe to UDP 43439, validates reply headers, CCU3 types, serials and source addresses,
and deduplicates serial/address pairs. Responses are limited to 1024 bytes and
128 candidates. Concurrent callers share the active scan. Timeouts, bind/send
errors and app shutdown close the socket; no background discovery is scheduled.
No credentials or CCU process data are exchanged by the scanner.

Discovery produces draft URL suggestions, not saved configurations. New
connections use HTTPS 2122 and MQTTS 8883; existing connections keep their schemes,
ports and REST paths. The MQTT hostname changes only when it matched the previous
REST hostname. Selecting a result fills the form without changing credentials or
CA trust. The usual REST/MQTT validation must pass before saving or reconnecting.
TLS certificate and hostname verification remain enabled.

Configurations optionally store `ccuSerial` alongside their persistent random ID.
Rediscovery filters by that serial and rejects multiple addresses claiming it.
Older manual connections can associate a serial on the next explicit save.
An established serial cannot be replaced or cleared by editing the connection;
a different controller needs a new connection. Discovery serials are unauthenticated
network claims. Endpoints are never replaced automatically and no saved credentials
are sent to suggestions during discovery. Pairing identities remain connection ID
plus sensor serial, so saving a changed address preserves paired devices.

Native read-only capabilities show handle position, four illuminance values,
outdoor temperature and humidity, or contact state, plus estimated battery,
low battery, voltage and device RSSI. SRH also shows optional tamper.
SLO retains all four `measure_luminance.*` IDs and uses a two-AA-cell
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
measurement IDs, so drivers cannot pair each other's devices. All seven have
the same connection editor view. Connection checks count all supported models.

Pairing receives saved connection details through the password-redacted connection
list: URLs, username, CA certificate, CCU serial and a hasPassword flag. The first
selected saved connection and subsequent selections populate the visible form
read-only, with a saved-password placeholder and a hint pointing to app settings
for editing. Continue selects its existing ID; no save or discovery scan is needed,
and the server uses its stored credentials. New connections have editable fields
and Find CCUs; switching selections clears previous fields, passwords and discovery
results. Controls stay disabled while the initial connection list loads.

`drivers/HmIP-STHO-A/state.js` validates HmIP-STHO-A temperature (−20 to +55 °C), humidity
(0–99%) and optional voltage (0–5 V), with strict metadata types and per-channel
status gating. Both climate readings and the shared health checks must
be valid for availability. An unusable reading clears only its own capability;
optional absent datapoints stay unknown. Two AA cells use a 2.4–3.0 V
battery estimate, capped at 10% when `LOW_BAT` is true. Other discovered values
such as `TEMPERATURE_OUT_OF_RANGE` are exposed through diagnostics. It uses
Homey's built-in capability Flow cards and adds no custom triggers. Repeated
values skip capability writes; Homey controls built-in card behavior during
initialization, retained updates and recovery.

`lib/contact-state.js`, shared by `drivers/HmIP-SWDM-2/state.js` and
`drivers/HmIP-SCI/state.js`, validates each contact's metadata-typed `STATE`:
Booleans are used directly; numeric ENUM/INTEGER 0 (closed) and 1 (open) become
false/true. Other values and bad process quality clear `alarm_contact` to unknown.
Contact state and the shared health checks determine availability. Two AAA
cells use a 2.4–3.0 V estimate, with low battery capped at 10%; optional
voltage status gates the matching channel. SWDM-2 does not publish `SABOTAGE` and
has no tamper capability; its device initialization removes `alarm_tamper` from
already paired devices.
Every discovered datapoint remains visible in diagnostics.

`drivers/HmIP-SCI/state.js` also validates `SABOTAGE` as a Boolean and exposes
`alarm_tamper` independently of contact and health. Missing, invalid and bad-quality
tamper values remain unknown; they do not block availability or contact transitions.
SCI uses two AAA cells, the same battery/voltage/RSSI conversions as SWDM-2, and
metadata-driven channel selection. Pairing requires usable BOOL/ENUM/INTEGER
contact metadata and stores the usual connection-ID/serial identity. The same
connection editor, initialization, MQTT lifecycle and full datapoint diagnostics
serve SCI. The settings summary displays contact, tamper and estimated battery.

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
`srh_removed` event names serve all seven models; diagnostics include the model ID
and capabilities computed by the model's validated state. Compact sensor cards
use those capabilities rather than converting raw process values in the browser,
so quality/status gating also applies to the summary. Values/names are rendered
as text. Unknown readings stay unknown; raw stale values remain in the details.
This list contains registered Homey devices, not the CCU's complete inventory;
newly discovered plugs appear here after pairing and device initialization.

Settings have two accessible tabs in this order: CCU connections, Live devices.
Tabs only hide/show their existing panels, so drafts and realtime listeners remain
intact and switching does not request a new snapshot. The active tab name is the
only value stored in browser localStorage; storage failures fall back to the
connections tab. Arrow keys, Home and End support keyboard navigation. The form
groups controller details, endpoint URLs and credentials/CA trust, with longer
instructions in a native details element. Sensor datapoint tables are also native
details elements; updates preserve the same details/summary nodes, their expanded
state and keyboard focus. Initial load errors appear outside both panels.

Saved CCU configurations use random persistent IDs. Secrets reside only in app
settings and are redacted from configuration API responses and pairing results.
HTTP Basic and MQTT authentication use the same CCU-Jack account. Optional PEM CA
certificates support local certificate trust without disabling TLS verification.
HTTP/MQTT plaintext is possible only through explicitly entered plaintext URLs.
Errors exposed to users/logs are bounded messages without payloads or credentials.

## Plug switching

`drivers/HmIP-PS-2/state.js` selects a read-only Boolean STATE for relay feedback
and the first writable Boolean STATE for commands, sorted by discovered channel.
The CCU-Jack `operations` bitmask uses read=1, write=2 and event=4; missing or
unsupported metadata excludes the plug from pairing. Normal PS-2 channels are 2
for feedback and 3 for the first virtual receiver. No other virtual channel is
written or used as physical feedback. All channels remain in diagnostics.

Native capabilities are `onoff`, RSSI, optional internal device temperature and
the optional overheating alarm. The plug has no battery or consumption capability.
Shared health checks and discovered overheating/overload faults gate availability
separately from broker connectivity. Overheating maps to `alarm_heat` as well.
CCU-Jack can leave ERROR_OVERHEAT and ERROR_OVERLOAD at uncertain false
`{ v: false, s: 100, ts: ... }`, including a zero timestamp, after a reboot.
These readings and missing alarm reports remain unknown without blocking valid
relay state and reachability, including during the automatic snapshot grace period.
Malformed and other bad-quality reports still block availability.
Each confirmed active alarm is remembered across MQTT epochs,
including `alarm_heat`; only a valid false report clears it. Uncertain false cannot
clear a known alarm. This memory belongs to the running PS-2 state instance.
Bad measurement quality clears only the affected measurement; invalid feedback
blocks control.

`drivers/HmIP-PS-2/device.js` registers the standard onoff capability listener.
User/Flow commands have a separate sequential queue, allowing MQTT feedback to
continue through the shared update queue while a write is pending. Writes use
VEAP `PUT /~exgdata` with one `writePVs` entry containing a Boolean value; no
timestamp or process quality is invented. A single null `writeErrors` entry is
required for acknowledgement. Permission failures and device/server rejections
produce bounded localized errors without forwarding response details.

Each action requires both HTTP acknowledgement and matching valid relay feedback.
The 10-second confirmation deadline starts with the request; HTTP has its own
10-second operation bound. Same-state requests can use an already matching relay
value. Commands never set the relay capability optimistically. Other virtual
channel reports cannot confirm a mismatched physical state. CCU links/programs
may prevent the requested relay state; the action then fails confirmation.

Connection generations and offline epochs invalidate queued commands even when
the connection recovers before an outstanding HTTP response completes. Pending
confirmations and their timers are cleared on failures, outages, connection edits,
deletion and shutdown. An already transmitted command cannot be recalled. No
automatic retries, delayed outage delivery, polling or synthetic switching occurs.

## Flow contracts

The custom Flow IDs are:

- Device trigger `HmIP-SRH-changed` and condition `HmIP-SRH-state-is`.
- Global trigger `HmIP-SRH-changed-generic`.
- Conditions `HmIP-SRH-all-same`, `HmIP-SRH-any-have-state`,
  `HmIP-SRH-any-is-unavailable`.

State IDs stay `"0"` closed, `"1"` tilted, `"2"` open. The generic trigger retains
raw string `state` and `device` tags and adds `state_label` and `device_serial`.
All-windows conditions require at least one device.
State conditions require availability to avoid using stale
values from offline devices.

SLO adds device triggers `HmIP-SLO-{current,average,lowest,highest}-changed` with a
numeric `luminance` tag in lux. Only live measurement changes from valid baselines
while available trigger these cards; initial values, retained reports, snapshots,
status recovery and duplicates do not. Standard capability cards are managed by
Homey and do not share these custom initialization guarantees.

SWDM-2 and SCI add `HmIP-SWDM-2-changed` and `HmIP-SCI-changed`, respectively,
each a device trigger with a Boolean `state` tag:
true is open and false is closed. It fires for each validated live edge after
updating the native `alarm_contact` capability and availability. Use the event tag
for the transition value; standard capability cards remain controlled by Homey.

## WRC6 button events

`drivers/HmIP-WRC6/state.js` maps metadata topics to channels 1–6, preserving the
physical button numbers. Pairing requires `PRESS_SHORT` and `PRESS_LONG` on every
button, with ACTION or BOOL metadata and event permission when operations are
provided. `PRESS_LONG_START` and `PRESS_LONG_RELEASE` are optional extensions.
All discovered points remain subscribed and visible in diagnostics, including
unrecognized points. Automatic snapshots also exclude the four known button IDs
when older or inconsistent metadata labels them readable BOOLs.

A press is an event rather than a value transition: each valid live true report
emits `{ button, press }`, including the first report, repeated true values and
equal timestamps. There is no baseline, debounce, inferred release, or long-press
timer. False reports and bad-quality/invalid payloads remain diagnostic updates.
Retained/snapshot/duplicate reports never trigger. Older reports in the current
epoch are rejected by the shared process-value validator. Transport-level replay
detection still permits first-seen DUP packets and fresh packet-ID reuse.

Availability uses the shared health checks, so event-only button datapoints do not
block initialization. Missing/invalid UNREACH, explicit ERROR_CODE faults
and a disconnected broker suppress presses independently. Reconnect clears the
current-value epoch; retained last presses are never replayed. Events received
while unavailable are not queued for later replay. Outage delivery guarantees
require verification of the actual CCU-Jack/broker configuration.

The shared device queue awaits capability updates, availability and each Flow
before accepting the next queued report. Four device cards `HmIP-WRC6-{short,long,
long-start,long-release}` filter by a string button selector (`1`–`6`); the trigger
state and numeric `button` token carry the received channel. A rejected Flow is
handled without blocking later reports. Connection changes and deletion discard
obsolete queued operations using the existing generation guard.

Native battery, low-battery alarm, voltage/status and RSSI follow the two-AAA
conversion used by SCI; they do not depend on button state. The settings page shows
validated voltage, signal and battery values plus the complete raw datapoint table.
WRC6 uses the shared pairing editor and connection-ID/serial identity.

## Sources and next models

- [HmIP-WRC6 manufacturer manual](https://homematic-ip.com/sites/default/files/downloads/142308a0_hmip-wrc6_um_ge.pdf)
- [Manufacturer datapoint reference: WRC6_V1, channels 1–6](https://www.eq-3.de/Downloads/eq3/download%20bereich/hm_web_ui_doku/HmIP_Device_Documentation.pdf)
- [Firmware-dependent WRC6 long-start/release datapoints](https://forum.fhem.de/index.php?topic=123686.315)
- [CCU button notification setup example](https://community.openhab.org/t/hmip-wrc6-channels-for-press-short-missing/26529)
- [HmIP-SCI manufacturer specifications](https://homematic-ip.com/en/product/contact-interface)
- [Manufacturer datapoint reference: SCI_V1, STATE and SABOTAGE](https://www.eq-3.de/Downloads/eq3/download%20bereich/hm_web_ui_doku/HmIP_Device_Documentation.pdf)

- [HmIP-PS-2 manufacturer specifications](https://homematic-ip.com/en/product/pluggable-switch)
- [CCU device type suffix example: HmIP-PS-2 9YM](https://homematic-forum.de/forum/viewtopic.php?t=81009)
- [PS-2 feedback and command channel discussion](https://homematic-forum.de/forum/viewtopic.php?t=84685)
- [PS-2 device temperature and overheat datapoints](https://homematic-forum.de/forum/viewtopic.php?f=35&t=80884)
- [Homey capabilities and standard control listeners](https://apps.developer.homey.app/the-basics/devices/capabilities)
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
XML-API polling, LAST_CHANGE variables or inferred Boolean inversions. The bounded
UDP discovery exception locates controllers only. Devices paired with another
Homey app ID need new pairing; no cross-app migration is implemented.
