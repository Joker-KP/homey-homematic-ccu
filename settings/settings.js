'use strict';

function onHomeyReady(Homey) {
  const select = document.getElementById('connection');
  const status = document.getElementById('status');
  const save = document.getElementById('save');
  const remove = document.getElementById('delete');
  const fields = ['name', 'restUrl', 'mqttUrl', 'username', 'password', 'ca'];
  const devices = new Map();
  let connections = [];
  const api = (method, path, body = null) => new Promise((resolve, reject) => {
    Homey.api(method, path, body, (error, value) => error ? reject(error) : resolve(value));
  });
  const errorText = error => error.message || String(error);

  function receiveDevice(device) {
    if ((devices.get(device.id)?.revision || 0) > (device.revision || 0)) return;
    devices.set(device.id, device);
    renderDevice(device);
  }

  function edit() {
    const config = connections.find(item => item.id === select.value) || {};
    for (const field of fields) document.getElementById(field).value = config[field] || '';
    document.getElementById('clearPassword').checked = false;
    remove.disabled = !select.value;
  }

  async function loadConnections(id = select.value) {
    connections = await api('GET', '/connections');
    select.replaceChildren();
    for (const config of [{ id: '', name: Homey.__('setup.new_connection') }, ...connections]) {
      const option = document.createElement('option');
      option.value = config.id;
      option.textContent = config.name;
      select.append(option);
    }
    select.value = id;
    edit();
  }

  function renderDevice(device) {
    let container = [...document.getElementById('devices').children].find(item => item.dataset.id === device.id);
    if (!container) {
      container = document.createElement('article');
      container.className = 'device';
      container.dataset.id = device.id;
      document.getElementById('devices').append(container);
    }
    const heading = document.createElement('h3');
    heading.textContent = device.name;
    const health = document.createElement('p');
    const reason = device.available ? 'settings.online' : (device.reason || 'device.connecting');
    health.textContent = `${device.serial} · ${Homey.__(reason, { code: device.errorCode })}`;
    const scroll = document.createElement('div');
    scroll.className = 'table-scroll';
    const table = document.createElement('table');
    const row = table.createTHead().insertRow();
    for (const key of ['datapoint', 'value', 'unit', 'quality', 'updated']) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = Homey.__(`settings.${key}`);
      row.append(cell);
    }
    const body = table.createTBody();
    const points = [...device.datapoints].sort((a, b) => Number(a.channel) - Number(b.channel) || a.id.localeCompare(b.id));
    for (const point of points) {
      const tr = body.insertRow();
      tr.title = point.title;
      if (!point.current) tr.className = 'stale';
      const value = point.pv ? JSON.stringify(point.pv.v) : '—';
      const quality = !point.current ? Homey.__('settings.stale')
        : point.invalid ? Homey.__('settings.invalid') : point.pv?.s === 0 ? Homey.__('settings.good') : String(point.pv?.s);
      for (const text of [`${point.channel}/${point.id}`, value, point.unit, quality,
        point.pv ? new Date(point.pv.ts).toLocaleString() : '—']) {
        tr.insertCell().textContent = text;
      }
    }
    scroll.append(table);
    container.replaceChildren(heading, health, scroll);
    document.getElementById('empty').hidden = devices.size > 0;
  }

  select.addEventListener('change', edit);
  document.getElementById('connection-form').addEventListener('submit', async event => {
    event.preventDefault();
    save.disabled = true;
    remove.disabled = true;
    status.textContent = Homey.__('setup.testing');
    try {
      const body = { id: select.value || undefined, clearPassword: document.getElementById('clearPassword').checked };
      for (const field of fields) body[field] = document.getElementById(field).value;
      const result = await api('POST', '/connections', body);
      await loadConnections(result.id);
      status.textContent = Homey.__('setup.saved', { count: result.found });
    } catch (error) { status.textContent = errorText(error); }
    finally { save.disabled = false; remove.disabled = !select.value; }
  });
  remove.addEventListener('click', () => {
    Homey.confirm(Homey.__('setup.confirm_delete'), async (error, confirmed) => {
      if (error || !confirmed) return;
      save.disabled = true;
      remove.disabled = true;
      try {
        await api('DELETE', `/connections/${encodeURIComponent(select.value)}`);
        await loadConnections('');
        status.textContent = '';
      } catch (error) { status.textContent = errorText(error); }
      finally { save.disabled = false; remove.disabled = !select.value; }
    });
  });
  Homey.on('srh_device', receiveDevice);
  Homey.on('srh_removed', id => {
    devices.delete(id);
    for (const item of document.getElementById('devices').children) {
      if (item.dataset.id === id) item.remove();
    }
    document.getElementById('empty').hidden = devices.size > 0;
  });
  Homey.ready();
  Promise.all([loadConnections(), api('GET', '/devices').then(result => {
    for (const device of result) receiveDevice(device);
  })]).catch(error => { status.textContent = errorText(error); });
}
