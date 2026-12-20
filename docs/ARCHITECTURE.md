# CCU-Jack integration plan

This describes intended behavior. The initial scaffold implements only app
initialization, driver/capability metadata and explicit placeholder messages.

## Data path

```text
HmIP sensor -> CCU3 -> CCU-Jack MQTT server -> shared app connection
                                              -> device capability updates
                                              -> Homey Flow events

Homey pairing -> CCU-Jack VEAP REST API -> inventory and datapoint metadata
```

CCU-Jack publishes device changes through MQTT. Its
[MQTT documentation](https://github.com/mdzio/ccu-jack/wiki/MQTT-Server) describes
status topics such as `device/status/<serial>/<channel>/<parameter>` and JSON
process values containing `v` (value), `ts` (timestamp) and `s` (status).
Datapoint metadata exposes `mqttStatusTopic`; prefer that metadata over guessed
channel numbers. Most status topics retain the most recent value.

Use the [VEAP API](https://github.com/mdzio/ccu-jack/wiki/VEAP-Dienste) for inventory
and datapoint metadata during setup and explicit resynchronization. Do not query
it on a timer for device updates. Transport, ports, credentials and certificate
trust need configuration in a future increment; none are currently hard-coded.

## Responsibilities

- **App:** own a connection registry keyed by CCU identity and manage shutdown.
- **Shared CCU-Jack client in lib/:** inventory requests, MQTT subscriptions,
  payload validation, reconnect/backoff and connection status.
- **Shared driver:** connection selection and listing supported CCU devices.
- **Shared device:** subscription lifecycle, common health/battery/signal data
  and ordered capability updates.
- **Model device:** explicit datapoint mapping and model-specific conversion.
- **Flow integration:** reference-compatible window handle triggers/conditions
  after model behavior is working.

These are responsibilities for later work, not additional client classes already
present in this scaffold. Use one connection per CCU rather than one per sensor.

## State and events

Initial or retained MQTT messages establish capability state. A later valid
value change may trigger a Flow. A repeated report of the same value does not
imply a transition, even if its timestamp is newer. Apply updates in order and
await capability writes and Flow triggers so quick changes are not reordered.

After reconnecting, resubscribe and restore current state without treating the
retained snapshot as a physical event. Test the chosen subscription QoS and
session behavior against CCU-Jack. Retained values provide a snapshot, not an
event history; changes during disconnection cannot be assumed recoverable.

Track MQTT connectivity separately from CCU/device health, including reachability
and explicit error datapoints. A quiet sensor is not necessarily offline. Do not
carry over the reference's assumption that a polling response arrives every minute.

The polling implementation's synthetic Boolean inversion and CCU LAST_CHANGE
system-variable workaround do not belong in this data path. Subscribe to actual
device datapoints. Verify on CCU3 that each target model emits the required events
before promising complete transition delivery.

## Parity checklist for later increments

- Four model mappings, battery level, signal strength, tamper where applicable,
  and meaningful availability/errors.
- `homematic_rhs_state`: `"0"` closed, `"1"` tilted, `"2"` open.
- Device Flow IDs: `HmIP-SRH-changed`, `HmIP-SRH-state-is`.
- Global Flow IDs: `HmIP-SRH-changed-generic`, `HmIP-SRH-all-same`,
  `HmIP-SRH-any-have-state`, `HmIP-SRH-any-is-unavailable`.
- Suppress initial handle change triggers and verify duplicate/reconnect behavior.
- Verify every model on Homey with CCU3/CCU-Jack after fixture-based checks.

Custom Flow manifests are deferred until their listeners are implemented.
The new app ID is separate from `com.homematic.sensors`; existing pairings and
Flows will not migrate automatically.
