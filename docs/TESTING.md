# Verification

## Local checks

```sh
npm ci
npm run lint
npm test
npm run build
npm run validate
npm run validate:publish
```

The fixture suite uses synthetic CCU-Jack metadata/process values, a localhost
HTTP server, an MQTT test broker, a Homey SDK double and a browser DOM. Test serials,
usernames and passwords are synthetic. It does not access a physical CCU or Homey.
The tests need permission to bind/connect to localhost.
UDP discovery fixtures also bind only to localhost; they never broadcast on the
real network. They check the exact probe bytes, CCU3 reply validation, duplicate
and conflicting serials, concurrent scans, result limits, timeouts, socket failures,
shutdown and cleanup. Application/UI tests check credential-free suggestions,
serial matching, legacy manual connections, editable URL drafts, custom endpoint
preservation, stale responses, retry and explicit validated saving.

Model state suites live in `test/drivers/<model>/state.test.js`, mirroring the
production driver folders. Homey lifecycle, transport and UI integration suites
remain at the top level of `test/`; fixtures and helpers are shared there.
`npm test` includes both the top-level and per-driver suites.

All five battery-device fixtures include INSTALL_TEST marked read/write/event.
Pairing/reconnect regressions verify it stays out of REST readPaths, remains in
MQTT subscriptions and diagnostics, receives true/false live reports, and becomes
stale after reconnect without retained data. Real UNREACH still blocks availability
and clears through normal reports. Transport tests cover filtered response/topic
alignment, ACTION/event-only/write-only exclusions, empty snapshots and older
stored metadata without operations.

Coverage includes discovery filtering and duplicate pairing, metadata-driven
subscriptions, authentication errors, bounded HTTP operations, retained startup
values, rapid state transitions, duplicate/stale/invalid messages, faults,
reconnect/resubscription, shared client ownership, shutdown, capability/Flow order,
aggregate conditions, secret redaction, and connection edits. SLO coverage includes
all four lux mappings, zero/fractional readings, status/quality gating, missing
optional datapoints, two-AA battery conversion, all four change triggers, arbitrary
channels and mixed-model client ownership. STHO-A coverage includes both climate
mappings, negative/zero/boundary readings,
invalid payloads, per-channel status/quality gating, battery conversion, partial
initialization, faults, repeated-write suppression, retained values, reconnects,
connection edits, shutdown and mixed ownership with both other supported models.
SWDM-2 tests exercise Boolean and numeric enum contacts, strict payload validation,
optional values/alarms, health initialization, a 41-edge same-timestamp MQTT burst
behind a blocked capability write, a blocked/rejected Flow trigger, a delayed REST
snapshot, retained values, outages, connection edits and deletion during queued
updates. Capability writes and custom Flow tags must preserve every opening and
closing edge in order. Transport tests distinguish first-seen DUP packets from
replays and check packet-ID reuse and reconnect resets. All six models share one
client in integration tests.
SCI repeats the contact burst/lifecycle regressions and additionally checks strict
Boolean tamper validation, independent alarm updates, unknown/quality handling,
unsupported contact metadata at pairing, arbitrary channels and English/Polish
contact/tamper summaries. Its INSTALL_TEST is an intentionally synthetic optional
action used to verify snapshot exclusion if a device exposes it.
PS-2 tests distinguish relay feedback from all virtual channels, require writable
Boolean metadata and verify native state, optional temperature/overheat readings,
invalid quality and health gating. Real HTTP/MQTT tests verify true/false commands,
write acknowledgements and permission failures, feedback confirmation, sequential
actions, unchanged relay state on failure, and cancellation without replay after
outages, connection edits, deletion and shutdown, including a delayed HTTP response.
The standard plug fixture reports `HmIP-PS-2 9YM`. Discovery tests include canonical
and suffixed PS-2 types and exclude similar unsupported model names. A multi-plug
test pairs both types on one connection, checks the settings API, skips existing
pairings and verifies that switching one suffixed plug leaves the others unchanged.
DOM tests cover pairing for all six models and independent realtime
updates/removal in a mixed-model settings view.
Saved-connection pairing tests cover all six models: initial and changed selections
populate URLs, username and CA without returning the password; Continue reuses the
saved ID and server-side credentials without saving or scanning again. Switching
to a new connection clears previous fields/passwords and restores editing. Pending
discovery replies cannot overwrite a subsequently selected saved connection.
They also check connections-first tab order, keyboard navigation, restoring the
last tab, the empty-state shortcut, preserving unsaved credentials across tabs,
push updates in hidden panels, and retaining expanded datapoints and focus during
updates. Summary tests cover all six models, validated rather than raw readings,
zero/false/negative values, unknown values and stale diagnostics in English/Polish.
Model integration fixtures check that diagnostics carry validated capabilities.

The two-sensor Flow regression checks app-wide trigger evaluation as each open
sensor closes: any-closed passes after the first, and all-closed after the last.
It also checks that repeated reports do not trigger and that faulty or unreachable
sensors do not satisfy state conditions using their last-known positions.

Homey validation checks packaging and manifest contracts. It does not prove that
a physical sensor/firmware supplies each optional datapoint. The mock Homey SDK
checks integration behavior but does not replace running the app on Homey.

## Hardware checklist

Use an explicitly selected target Homey and CCU3. No hardware verification has
been performed in this workspace.

1. Install the app with Homey CLI and save working CCU-Jack REST/MQTT endpoints.
   Before saving, use Find CCUs in pairing and settings on the same subnet. Check
   the CCU type, serial and address, multiple-controller selection and the manual
   fallback when broadcast or UDP 43439 is blocked. Verify CCU-Jack access and
   certificate hostname coverage separately. Change the selected CCU's IP safely,
   then Rediscover CCU, review the proposed URLs and test/save. Confirm the saved
   connection ID and paired devices survive, custom ports/paths and external MQTT
   brokers are preserved, and other CCUs are excluded by serial. Check that closing
   the app during a scan releases its socket. No real-network discovery or address
   recovery has been hardware-verified in this workspace.
2. Check authentication and certificate trust, then discover and pair at least
   two HmIP-SRH sensors, one HmIP-SLO, one HmIP-STHO-A, one HmIP-SWDM-2,
   one HmIP-PS-2 and one HmIP-SCI.
   Confirm each driver excludes other model types, incomplete metadata and existing pairings.
3. Compare native values and every datapoint row with the CCU-Jack navigator.
   Confirm the actual channel mapping, handle enum, all four illuminance values,
   measurement statuses, two-cell voltage and RSSI encodings. Confirm SLO reporting
   cadence and whether current illumination updates on the selected firmware.
   Compare STHO-A temperature, humidity, their statuses and battery voltage; verify
   negative and zero temperature readings when practical. Compare SWDM-2 raw STATE
   type and 0/1 or false/true semantics, battery voltage and optional alarms.
4. Move each handle closed → tilted → open and back, including quick changes.
   Verify one custom trigger per received live transition, with conditions seeing
   the new value and tags identifying the correct device. Vary light on the SLO,
   checking the four custom change cards and numeric tags against CCU-Jack.
   Check Homey's built-in comparison cards and null/unknown rendering separately.
   For STHO-A, check the standard temperature/humidity change cards, numeric tags
   and comparisons, including Homey's initialization/recovery behavior.
5. On SWDM-2 and SCI, open → close → open repeatedly, including the shortest practical
   pulses. Capture actual CCU-Jack MQTT reports and compare each received edge
   against native contact writes and the custom Contact state changed Flow tags.
   Verify both true and false events, same-timestamp edges and repeated reports.
   Inspect sensor/CCU transmission delay/debounce settings if physical edges do not
   reach the broker. The app cannot recover transitions missing upstream.
   For SCI, compare the wired contact's configured polarity with CCU `STATE`,
   open/close the case and confirm the independent `SABOTAGE`/tamper alarm,
   including Homey's standard alarm cards and the English/Polish settings summary.
6. On PS-2, verify relay feedback (normally channel 2) and writable virtual STATE
   (normally channel 3) against the navigator. Use the tile, Turn on, Turn off and
   Toggle actions and compare physical relay state, MQTT reports and action results.
   Test the local button and external CCU actions. Confirm virtual-channel reports
   cannot replace relay feedback, and check any CCU channel links/programs that
   keep the physical relay on. Verify read-only credentials fail commands clearly.
   Interrupt the connection during an action and confirm it is not replayed after
   recovery. Use an unloaded plug or a harmless lamp for explicit hardware tests.
   Compare optional internal temperature and overheat reports without inducing a fault.
7. Confirm low battery, SRH tamper, device reachability and explicit error reporting
   using safe device/CCU facilities. Verify availability recovery.
8. Restart the app and interrupt/restore CCU-Jack. Confirm unavailable reasons,
   subscription recovery and no custom sensor-change triggers for restored state.
   After a CCU restart, verify pairing and reconnects do not create an UNREACH
   service message on a sleeping battery device; INSTALL_TEST must not occur in
   automatic REST readPaths. Do not query INSTALL_TEST manually for this check.
9. Change connection settings, restart Homey, rename/delete devices and check that
   clients/listeners are released. Delete a connection after removing its devices.
10. Check the app settings value view on Homey mobile/web for live updates and safe
   rendering of device names/values. Compare English and Polish labels, both tabs,
   form groups, keyboard navigation and expanded datapoints. Verify that changing
   tabs during editing or live updates preserves the form and expanded sensors.

MQTT retained values hold only the current state. Events while disconnected are
not recovered. Some HomeMatic IP transmitters need CCU value usage configuration
to produce notifications; consult CCU-Jack's MQTT documentation if the CCU-Jack
navigator/broker does not receive expected events. This app does not infer events
or add polling workarounds for missing notifications.
