'use strict';

const serial = 'TESTWRC6001';
const definitions = [
  ['0', 'LOW_BAT', 'BOOL', false, '', 5],
  ['0', 'UNREACH', 'BOOL', false, '', 5],
  ['0', 'OPERATING_VOLTAGE', 'FLOAT', 2.85, 'V', 5],
  ['0', 'OPERATING_VOLTAGE_STATUS', 'ENUM', 0, '', 5],
  ['0', 'RSSI_DEVICE', 'INTEGER', 193, 'dBm', 5],
  ['0', 'RSSI_PEER', 'INTEGER', -69, 'dBm', 5],
  ['0', 'CONFIG_PENDING', 'BOOL', false, '', 5],
  ['0', 'DUTY_CYCLE', 'BOOL', false, '', 5],
  // Deliberately readable: automatic reads must still exclude INSTALL_TEST.
  ['0', 'INSTALL_TEST', 'BOOL', false, '', 7],
];

for (let button = 1; button <= 6; button++) {
  for (const id of ['PRESS_SHORT', 'PRESS_LONG', 'PRESS_LONG_START', 'PRESS_LONG_RELEASE']) {
    // START/RELEASE are optional, firmware-dependent extensions.
    definitions.push([String(button), id, 'ACTION', false, '', 4]);
  }
}

const metadata = definitions.map(([channel, id, type, , unit, operations]) => ({
  '~path': `/device/${serial}/${channel}/${id}`,
  mqttStatusTopic: `device/status/${serial}/${channel}/${id}`,
  title: `Fixture ${id}`, type, id, unit, operations,
}));

const points = metadata.map(point => ({
  path: point['~path'], topic: point.mqttStatusTopic, id: point.id,
  channel: point['~path'].split('/')[3], title: point.title,
  type: point.type, unit: point.unit, values: [], operations: point.operations,
}));

const values = Object.fromEntries(definitions.map(([channel, id, , v]) => [
  `device/status/${serial}/${channel}/${id}`, { v, ts: 1000, s: 0 },
]));

const topic = (id, channel = '0') => `device/status/${serial}/${channel}/${id}`;

module.exports = { serial, metadata, points, values, topic };
