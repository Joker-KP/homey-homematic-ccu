'use strict';

const dgram = require('node:dgram');
const { isIPv4 } = require('node:net');

// eQ-3 discovery request: header, "eQ3-*", NUL, "*", NUL, "I".
const PROBE = Buffer.from('028f91c0016551332d2a002a0049', 'hex');
const HEADER = PROBE.subarray(0, 5);

function parseReply(message, address) {
  if (!Buffer.isBuffer(message) || message.length < 9 || message.length > 1024
    || !message.subarray(0, 5).equals(HEADER) || !isIPv4(address)) return null;
  const first = Number(address.split('.')[0]);
  if (first === 0 || first >= 224) return null;
  const typeEnd = message.indexOf(0, 5);
  if (typeEnd < 6 || typeEnd > 85) return null;
  const serialEnd = message.indexOf(0, typeEnd + 1);
  if (serialEnd < 0 || serialEnd - typeEnd > 65) return null;
  const type = message.toString('utf8', 5, typeEnd);
  const serial = message.toString('utf8', typeEnd + 1, serialEnd);
  if (!/^eQ3-[A-Za-z0-9_-]*CCU3(?:-[A-Za-z0-9_-]+)?$/.test(type)
    || !/^[A-Za-z0-9_-]{1,64}$/.test(serial)) return null;
  return { type, serial, address };
}

class CcuDiscovery {
  constructor({ timeout = 5000, address = '255.255.255.255', port = 43439,
    bindAddress = '0.0.0.0', createSocket = dgram.createSocket } = {}) {
    this.timeout = timeout;
    this.address = address;
    this.port = port;
    this.bindAddress = bindAddress;
    this.createSocket = createSocket;
    this.active = null;
    this.closed = false;
  }

  scan() {
    if (this.closed) return Promise.reject(new Error('errors.discovery'));
    if (this.active) return this.active.promise;
    let resolve, reject;
    const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    const scan = { promise };
    this.active = scan;
    const found = new Map();
    let socket;
    const finish = error => {
      if (this.active !== scan) return;
      this.active = null;
      clearTimeout(scan.timer);
      const settle = () => {
        if (error) reject(new Error('errors.discovery'));
        else resolve([...found.values()].sort((a, b) => a.serial.localeCompare(b.serial)
          || a.address.localeCompare(b.address)));
      };
      try { socket.close(settle); } catch { settle(); }
    };
    scan.cancel = () => finish(new Error('errors.discovery'));
    scan.timer = setTimeout(() => finish(), this.timeout);
    try {
      socket = this.createSocket('udp4');
      socket.on('error', finish);
      socket.on('close', () => { if (this.active === scan) scan.cancel(); });
      socket.on('message', (message, remote) => {
        if (this.active !== scan || remote.port !== this.port) return;
        const ccu = parseReply(message, remote.address);
        if (ccu && found.size < 128) found.set(`${ccu.serial}:${ccu.address}`, ccu);
      });
      socket.bind(0, this.bindAddress, () => {
        if (this.active !== scan) return;
        try {
          socket.setBroadcast(true);
          socket.send(PROBE, this.port, this.address, error => { if (error) finish(error); });
        } catch (error) { finish(error); }
      });
    } catch (error) { finish(error); }
    return promise;
  }

  close() {
    this.closed = true;
    this.active?.cancel();
  }
}

module.exports = { CcuDiscovery, parseReply };
