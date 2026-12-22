'use strict';

const serial = 'TESTPS2001';
const model = 'HmIP-PS-2 9YM';
const definitions = [
  ['0', 'UNREACH', 'BOOL', false, '', 5],
  ['0', 'ERROR_CODE', 'INTEGER', 0, '', 5],
  ['0', 'ERROR_OVERHEAT', 'BOOL', false, '', 5],
  ['0', 'ERROR_OVERLOAD', 'BOOL', false, '', 5],
  ['0', 'ACTUAL_TEMPERATURE', 'FLOAT', 27.5, '°C', 5],
  ['0', 'RSSI_DEVICE', 'INTEGER', 193, 'dBm', 5],
  ['0', 'RSSI_PEER', 'INTEGER', -69, 'dBm', 5],
  ['0', 'CONFIG_PENDING', 'BOOL', false, '', 5],
  ['0', 'DUTY_CYCLE', 'BOOL', false, '', 5],
  ['1', 'PRESS_SHORT', 'ACTION', false, '', 4],
  ['2', 'STATE', 'BOOL', false, '', 5],
  ['3', 'STATE', 'BOOL', false, '', 7],
  ['4', 'STATE', 'BOOL', false, '', 7],
  ['5', 'STATE', 'BOOL', false, '', 7],
];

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

function topic(id, channel) {
  return points.find(point => point.id === id && (channel === undefined || point.channel === channel)).topic;
}

module.exports = { serial, model, metadata, points, values, topic };
