'use strict';

const http = require('node:http');
const net = require('node:net');
const { metadata, serial, values } = require('./fixtures/srh');
const slo = require('./fixtures/slo');
const stho = require('./fixtures/stho');
const swdm = require('./fixtures/swdm');
const ps = require('./fixtures/ps');
const sci = require('./fixtures/sci');
const wrc6 = require('./fixtures/wrc6');

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server.address().port;
}

async function fixtures(t, { handler, brokerOptions = {} } = {}) {
  const { Aedes } = await import('aedes');
  const broker = await Aedes.createBroker(brokerOptions);
  const mqttServer = net.createServer(broker.handle);
  const mqttPort = await listen(mqttServer);
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const request = { url: req.url, auth: req.headers.authorization };
    requests.push(request);
    if (handler) return handler(req, res);
    const url = new URL(req.url, 'http://fixture');
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/~query') {
      const mask = url.searchParams.get('~path');
      res.end(JSON.stringify(mask === '/device/*' ? [
        { '~path': `/device/${serial}`, type: 'HmIP-SRH', title: 'Test window' },
        { '~path': `/device/${slo.serial}`, type: 'HmIP-SLO', title: 'Test light sensor' },
        { '~path': `/device/${stho.serial}`, type: 'HmIP-STHO-A', title: 'Test outdoor sensor' },
        { '~path': `/device/${swdm.serial}`, type: 'HmIP-SWDM-2', title: 'Test magnetic contact' },
        { '~path': `/device/${ps.serial}`, type: ps.model, title: 'Test plug' },
        { '~path': `/device/${sci.serial}`, type: 'HmIP-SCI', title: 'Test contact interface' },
        { '~path': `/device/${wrc6.serial}`, type: 'HmIP-WRC6', title: 'Test wall remote' },
        { '~path': '/device/OTHER001', type: 'UNSUPPORTED', title: 'Other model' },
      ] : mask === `/device/${slo.serial}/*/*` ? slo.metadata
        : mask === `/device/${stho.serial}/*/*` ? stho.metadata
          : mask === `/device/${swdm.serial}/*/*` ? swdm.metadata
            : mask === `/device/${ps.serial}/*/*` ? ps.metadata
              : mask === `/device/${sci.serial}/*/*` ? sci.metadata
                : mask === `/device/${wrc6.serial}/*/*` ? wrc6.metadata : metadata));
    } else if (url.pathname === '/~exgdata') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      request.body = body;
      res.end(JSON.stringify({ readResults: body.readPaths.map(path => ({
        pv: { ...values, ...slo.values, ...stho.values, ...swdm.values, ...ps.values, ...sci.values, ...wrc6.values }[path.replace('/device/', 'device/status/')],
      })), writeErrors: body.writePVs.map(() => null) }));
    } else { res.statusCode = 404; res.end('{}'); }
  });
  const restPort = await listen(server);
  t.after(async () => {
    await new Promise(resolve => broker.close(resolve));
    await new Promise(resolve => mqttServer.close(resolve));
    await new Promise(resolve => server.close(resolve));
  });
  return {
    broker, requests,
    config: { name: 'Fixture CCU', restUrl: `http://127.0.0.1:${restPort}`, mqttUrl: `mqtt://127.0.0.1:${mqttPort}`, username: '', password: '', ca: '' },
    publish: (topic, pv, { retain = true } = {}) => new Promise((resolve, reject) => broker.publish({
      topic, payload: Buffer.from(JSON.stringify(pv)), qos: 1, retain,
    }, error => error ? reject(error) : resolve())),
  };
}

async function until(predicate, timeout = 3000) {
  const end = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() > end) throw new Error('Timed out waiting for fixture');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

module.exports = { fixtures, until };
