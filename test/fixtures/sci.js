'use strict';

const serial = 'TESTSCI001';
const definitions = [
  ['0', 'LOW_BAT', 'BOOL', false, ''],
  ['0', 'UNREACH', 'BOOL', false, ''],
  ['0', 'ERROR_CODE', 'INTEGER', 0, ''],
  ['0', 'OPERATING_VOLTAGE', 'FLOAT', 2.85, 'V'],
  ['0', 'OPERATING_VOLTAGE_STATUS', 'ENUM', 0, ''],
  ['0', 'RSSI_DEVICE', 'INTEGER', 193, 'dBm'],
  ['0', 'RSSI_PEER', 'INTEGER', -69, 'dBm'],
  ['0', 'CONFIG_PENDING', 'BOOL', false, ''],
  // Synthetic optional action: exercise snapshot exclusion even with readable metadata.
  ['0', 'INSTALL_TEST', 'ACTION', false, ''],
  ['0', 'SABOTAGE', 'BOOL', false, ''],
  ['0', 'DUTY_CYCLE', 'BOOL', false, ''],
  ['1', 'STATE', 'ENUM', 0, ''],
];

const metadata = definitions.map(([channel, id, type, , unit]) => ({
  '~path': `/device/${serial}/${channel}/${id}`,
  mqttStatusTopic: `device/status/${serial}/${channel}/${id}`,
  title: `Fixture ${id}`, type, id, unit,
  ...(id === 'INSTALL_TEST' ? { operations: 7 } : {}),
}));

const points = metadata.map(point => ({
  path: point['~path'], topic: point.mqttStatusTopic, id: point.id,
  channel: point['~path'].split('/')[3], title: point.title,
  type: point.type, unit: point.unit, values: [],
  ...(point.operations === undefined ? {} : { operations: point.operations }),
}));

const values = Object.fromEntries(definitions.map(([channel, id, , v]) => [
  `device/status/${serial}/${channel}/${id}`, { v, ts: 1000, s: 0 },
]));

function topic(id) {
  return points.find(point => point.id === id).topic;
}

module.exports = { serial, metadata, points, values, topic };
