# Changelog

## Unreleased

- Delay automatic state snapshots for 120 seconds after each MQTT connection,
  including the initial connection. Keep subscriptions and MQTT updates immediate.
- Serialize automatic device snapshots per CCU connection with a one-second gap
  after each read completes, reducing initialization bursts during CCU recovery.

- Allow devices with valid state and reachability to initialize while ERROR_CODE
  is unreported or contains CCU-Jack's uncertain zero-timestamp startup value.
  Keep that fault status unknown and preserve confirmed faults across MQTT
  reconnects until a valid clear report arrives.
- Explain unknown fault status and uncertain process quality in English/Polish
  live settings; show an unknown timestamp instead of a misleading 1970 date.

## 1.0.0 — 2026-12-21

- Implement HmIP-SCI discovery, pairing, contact and tamper alarms, two-AAA
  battery estimate, voltage, signal and complete live datapoint diagnostics.
- Share validated contact conversion and ordered Flow transitions with SWDM-2;
  preserve rapid equal-timestamp edges and suppress startup/reconnect changes.
- Bundle licensed SCI graphics with source attribution, extend English/Polish
  settings and verify all six models through protocol, lifecycle and UI fixtures.

- Recognize the CCU-reported HmIP-PS-2 9YM type as HmIP-PS-2 during discovery
  and connection checks. Preserve the existing driver/device IDs and validate
  pairing, live settings and independent control of multiple plugs.

- Populate saved CCU details in all five pairing forms and reuse stored passwords
  automatically. Show saved settings read-only, clear fields when adding a new
  connection, and keep connection editing in app settings.

- Exclude INSTALL_TEST from automatic initialization/reconnect reads to avoid
  provoking communication faults on sleeping HmIP devices. Keep MQTT diagnostics,
  skip action/non-readable datapoints in REST snapshots and preserve real UNREACH handling.

- Implement HmIP-PS-2 pairing, relay feedback, on/off control through Homey's
  standard actions, device temperature, overheating alarm, RSSI and diagnostics.
- Select feedback and writable virtual STATE channels from CCU-Jack metadata;
  validate VEAP write results and await matching relay feedback. Cancel interrupted
  and queued commands on outages, reconnection, deletion and shutdown.
- Bundle MIT-licensed HMIP-PS graphics with source and author notices. Extend
  English/Polish device settings and protocol, state, lifecycle and UI fixtures.

- Remove the unsupported tamper alarm from new and already paired HmIP-SWDM-2
  devices; this model does not publish `SABOTAGE`.

- Document the homey-matic driver catalog as the source for future device icons
  and streamline development documentation and build/lint configuration.

- Rename the app to HomeMatic CCU and update its English/Polish description to
  describe HomeMatic devices through CCU-Jack.

- Split app settings into CCU connections and Live sensors tabs, with connections
  first, keyboard navigation, remembered selection and preserved form drafts.
- Group connection fields and collapse help; show compact validated sensor cards
  with datapoint tables that stay expanded during live updates.

- Add user-initiated CCU3 discovery to all four pairing screens and app settings.
  Fill editable URL suggestions without sending credentials or changing live connections.
- Rediscover saved CCUs by serial and retain connection/device identities after
  explicit REST/MQTT validation. Preserve custom ports, paths and external brokers.
- Bound shared UDP scans, validate responses, clean up sockets, and cover discovery,
  rediscovery and manual fallback with localhost and UI fixtures.

## 0.9.0 — 2026-12-21

- Move model-specific state validation and conversion into each driver's state.js;
  keep shared datapoint validation and transport in lib.
- Mirror model state tests under test/drivers/<model>/ and include them in npm test.
- Restore the previous unreachable-device messages in English and Polish.

- Implement HmIP-SWDM-2 pairing, contact state, two-AAA battery estimate,
  voltage, low-battery alarm, signal and optional tamper through CCU-Jack.
- Add Contact state changed with a Boolean Open tag, preserving every received
  opening/closing edge in order, including rapid equal-timestamp bursts.
- Identify MQTT duplicate packets using packet IDs and topic/payload fingerprints
  instead of treating every DUP-flagged first delivery as an old report.
- Test slow writes/Flows, snapshot races, invalid values, faults, reconnects,
  shared ownership across all four models and the English/Polish settings UI.

- Implement HmIP-STHO-A pairing, temperature, humidity, two-cell battery estimate,
  voltage, low-battery alarm and signal through the shared CCU-Jack lifecycle.
- Validate climate measurement types, ranges and channel-specific statuses; expose
  every discovered datapoint and use Homey's standard capability Flow cards.
- Add STHO-A state, pairing, MQTT outage/reconnect and UI tests, including a shared
  connection with SRH and SLO. Update English/Polish messages and documentation.

- Implement HmIP-SLO pairing, four illuminance readings, two-cell battery estimate,
  voltage, low-battery alarm and signal through the shared CCU-Jack lifecycle.
- Add four SLO illuminance-change Flow cards with startup/reconnect suppression,
  measurement-status validation and tests for shared SRH/SLO connections.
- Extend the English/Polish settings view and documentation to both supported models.

- Implement HmIP-SRH discovery and pairing through configured CCU-Jack connections.
- Receive validated MQTT updates with shared clients, reconnect/backoff and ordered
  capability/Flow updates, without polling or synthetic transitions.
- Add native low-battery and voltage readings alongside existing values.
- Remove the unusable CCU signal capability from new and existing HmIP-SRH devices;
  keep RSSI_PEER visible in app settings for reference.
- Include ERROR_CODE directly in device fault messages in English and Polish.
- Restore six custom window handle Flow cards with initial/reconnect suppression.
- Add English/Polish connection setup and a live table of every status datapoint.
- Add protocol, Homey lifecycle, Flow and UI fixture tests and setup documentation.

## 0.1.0 — 2026-12-20

- Create the HomeMatic app (`com.homematic.ccu`) using Homey SDK 3 and Compose.
- Add four driver placeholders with their capability definitions.
- Reuse device graphics and the existing app icon.
- Add English/Polish placeholder messages and explicit unavailable pairing.
- Document the CCU-Jack MQTT/VEAP direction and incremental implementation plan.
- Add build, validation and lint commands; defer communication and custom Flows.
