# Changelog

## Unreleased

- Implement HmIP-SRH discovery and pairing through configured CCU-Jack connections.
- Receive validated MQTT updates with shared clients, reconnect/backoff and ordered
  capability/Flow updates, without polling or synthetic transitions.
- Add native low-battery, voltage and CCU RSSI readings alongside existing values.
- Restore six custom window handle Flow cards with initial/reconnect suppression.
- Add English/Polish connection setup and a live table of every status datapoint.
- Add protocol, Homey lifecycle, Flow and UI fixture tests and setup documentation.

## 0.1.0 — 2026-12-20

- Create the HomeMatic app (`com.homematic.ccu`) using Homey SDK 3 and Compose.
- Add four driver placeholders and preserve reference capability definitions.
- Reuse device graphics and the existing app icon.
- Add English/Polish placeholder messages and explicit unavailable pairing.
- Document the CCU-Jack MQTT/VEAP direction and incremental implementation plan.
- Add build, validation and lint commands; defer communication and custom Flows.
