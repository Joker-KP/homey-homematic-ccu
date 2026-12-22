'use strict';

function onHomeyReady(Homey) {
  const select = document.getElementById('connection');
  const status = document.getElementById('status');
  const save = document.getElementById('save');
  const remove = document.getElementById('delete');
  const sync = document.getElementById('sync-now');
  const find = document.getElementById('find-ccus');
  const use = document.getElementById('use-ccu');
  const discovered = document.getElementById('discovered-ccu');
  const fields = ['name', 'restUrl', 'mqttUrl', 'username', 'password', 'ca', 'ccuSerial'];
  const devices = new Map();
  let connections = [];
  let candidates = [];
  let discoveryVersion = 0;
  const api = (method, path, body = null) => new Promise((resolve, reject) => {
    Homey.api(method, path, body, (error, value) => error ? reject(error) : resolve(value));
  });
  const errorText = error => error.message || String(error);
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const tabPreference = 'homematic.settings.tab';
  const metrics = {
    'HmIP-SRH': [['homematic_rhs_state', 'handle', 'handle']],
    'HmIP-SLO': [
      ['measure_luminance.current', 'illumination_current', 'lx'],
      ['measure_luminance.average', 'illumination_average', 'lx'],
      ['measure_luminance.lowest', 'illumination_lowest', 'lx'],
      ['measure_luminance.highest', 'illumination_highest', 'lx'],
    ],
    'HmIP-STHO-A': [['measure_temperature', 'temperature', '°C'], ['measure_humidity', 'humidity', '%']],
    'HmIP-SWDM-2': [['alarm_contact', 'contact', 'contact']],
    'HmIP-WRC6': [['measure_voltage', 'voltage', 'V'], ['measure_signal_strength', 'signal_strength', 'dBm']],
    'HmIP-SCI': [['alarm_contact', 'contact', 'contact'], ['alarm_tamper', 'tamper', 'alarm']],
    'HmIP-PS-2': [['onoff', 'switch_state', 'switch'], ['measure_temperature', 'device_temperature', '°C']],
  };

  function activateTab(panel, remember = false) {
    for (const tab of tabs) {
      const selected = tab.dataset.panel === panel;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
    }
    if (remember) {
      try { window.localStorage.setItem(tabPreference, panel); } catch { /* Storage can be disabled. */ }
    }
  }

  document.querySelector('[role="tablist"]').setAttribute('aria-label', Homey.__('settings.navigation'));
  for (const tab of tabs) {
    tab.textContent = Homey.__(`settings.${tab.dataset.panel}_tab`);
    tab.addEventListener('click', () => activateTab(tab.dataset.panel, true));
    tab.addEventListener('keydown', event => {
      let next;
      const index = tabs.indexOf(tab);
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      activateTab(tabs[next].dataset.panel, true);
      tabs[next].focus();
    });
  }
  let initialTab = 'connections';
  try {
    if (window.localStorage.getItem(tabPreference) === 'devices') initialTab = 'devices';
  } catch { /* The connections tab is the default when storage is unavailable. */ }
  activateTab(initialTab);
  document.getElementById('go-connections').addEventListener('click', () => {
    activateTab('connections', true);
    document.getElementById('connections-tab').focus();
  });

  function receiveDevice(device) {
    if ((devices.get(device.id)?.revision || 0) > (device.revision || 0)) return;
    devices.set(device.id, device);
    renderDevice(device);
  }

  function edit() {
    discoveryVersion++;
    candidates = [];
    discovered.replaceChildren();
    document.getElementById('ccu-results').hidden = true;
    const config = connections.find(item => item.id === select.value) || {};
    for (const field of fields) document.getElementById(field).value = config[field] || '';
    document.getElementById('recoveryDelay').value = config.recoveryDelay ?? 120;
    document.getElementById('clearPassword').checked = false;
    remove.disabled = !select.value;
    sync.disabled = !select.value;
    find.textContent = Homey.__(config.ccuSerial ? 'setup.rediscover_ccu' : 'setup.find_ccus');
    status.textContent = '';
  }

  function busy(value) {
    for (const control of [save, remove, sync, find, use, select]) control.disabled = value;
    remove.disabled = value || !select.value;
    sync.disabled = value || !select.value;
  }

  sync.addEventListener('click', async () => {
    busy(true);
    status.textContent = Homey.__('settings.sync_requesting');
    try {
      const result = await api('POST', `/connections/${encodeURIComponent(select.value)}/sync`);
      status.textContent = Homey.__('settings.sync_requested', { count: result.count });
    } catch (error) { status.textContent = errorText(error); }
    finally { busy(false); }
  });

  find.addEventListener('click', async () => {
    const version = ++discoveryVersion;
    busy(true);
    status.textContent = Homey.__('setup.searching_ccus');
    try {
      const results = await api('POST', '/discovery', { connectionId: select.value || undefined });
      if (version !== discoveryVersion) return;
      candidates = results;
      discovered.replaceChildren();
      for (const [index, ccu] of candidates.entries()) {
        const option = document.createElement('option');
        option.value = String(index);
        option.textContent = `${ccu.type} · ${ccu.serial} · ${ccu.address}`;
        discovered.append(option);
      }
      document.getElementById('ccu-results').hidden = candidates.length === 0;
      status.textContent = Homey.__(candidates.length ? 'setup.ccus_found' : 'setup.ccus_empty', { count: candidates.length });
    } catch (error) {
      if (version === discoveryVersion) {
        candidates = [];
        document.getElementById('ccu-results').hidden = true;
        status.textContent = errorText(error);
      }
    } finally { busy(false); }
  });

  use.addEventListener('click', () => {
    const ccu = candidates[Number(discovered.value)];
    if (!ccu) return;
    for (const key of ['restUrl', 'mqttUrl', 'ccuSerial']) document.getElementById(key).value = ccu[key];
    if (!document.getElementById('name').value) document.getElementById('name').value = ccu.name;
    status.textContent = Homey.__('setup.ccu_selected');
  });

  async function loadConnections(id = select.value) {
    connections = await api('GET', '/connections');
    select.replaceChildren();
    for (const config of [{ id: '', name: Homey.__('setup.new_connection') }, ...connections]) {
      const option = document.createElement('option');
      option.value = config.id;
      option.textContent = config.id ? `${config.name} · ${new URL(config.restUrl).host}` : config.name;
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
      const header = document.createElement('div');
      header.className = 'device-header';
      header.append(document.createElement('h3'));
      const model = document.createElement('span');
      model.className = 'device-model';
      header.append(model);
      const health = document.createElement('p');
      health.className = 'device-health';
      const overview = document.createElement('dl');
      overview.className = 'device-summary';
      const details = document.createElement('details');
      details.className = 'datapoint-details';
      const summary = document.createElement('summary');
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
      table.createTBody();
      scroll.append(table);
      details.append(summary, scroll);
      container.append(header, health, overview, details);
      document.getElementById('devices').append(container);
    }
    container.querySelector('h3').textContent = device.name;
    container.querySelector('.device-model').textContent = device.model || '';
    const health = container.querySelector('.device-health');
    const unknownFault = device.available && device.faultStatusUnknown;
    const reason = device.available ? (unknownFault ? 'settings.fault_unknown' : 'settings.online')
      : (device.reason || 'device.connecting');
    health.textContent = `${device.serial} · ${Homey.__(reason, { code: device.errorCode })}`;
    health.className = `device-health ${device.available ? 'is-available' : 'is-unavailable'}`;
    if (unknownFault) health.classList.add('fault-unknown');
    const overview = container.querySelector('.device-summary');
    overview.replaceChildren();
    const readings = metrics[device.model] || [];
    const battery = device.model === 'HmIP-PS-2' ? [] : [['measure_battery', 'battery_estimate', '%']];
    for (const [capability, label, unit] of [...readings, ...battery]) {
      const value = device.capabilities?.[capability];
      let text = null;
      if (unit === 'handle' && ['0', '1', '2'].includes(value)) text = Homey.__(`states.${value}`);
      else if (unit === 'contact' && typeof value === 'boolean') text = Homey.__(`states.${value ? '2' : '0'}`);
      else if (unit === 'switch' && typeof value === 'boolean') text = Homey.__(`states.${value ? 'on' : 'off'}`);
      else if (unit === 'alarm' && typeof value === 'boolean') text = Homey.__(`states.${value ? 'alarm' : 'no_alarm'}`);
      else if (!['handle', 'contact', 'switch', 'alarm'].includes(unit) && typeof value === 'number'
        && Number.isFinite(value)) text = `${value.toLocaleString()} ${unit}`;
      const item = document.createElement('div');
      item.dataset.capability = capability;
      const name = document.createElement('dt');
      name.textContent = Homey.__(`settings.${label}`);
      const reading = document.createElement('dd');
      reading.textContent = text ?? '—';
      if (text === null) {
        reading.className = 'unknown';
        reading.title = Homey.__('settings.unknown_value');
        reading.setAttribute('aria-label', Homey.__('settings.unknown_value'));
      }
      item.append(name, reading);
      overview.append(item);
    }
    const body = container.querySelector('tbody');
    body.replaceChildren();
    const points = [...device.datapoints].sort((a, b) => Number(a.channel) - Number(b.channel) || a.id.localeCompare(b.id));
    container.querySelector('summary').textContent = Homey.__('settings.all_datapoints', { count: points.length });
    for (const point of points) {
      const tr = body.insertRow();
      tr.title = point.title;
      if (!point.current) tr.className = 'stale';
      if (point.invalid) tr.classList.add('invalid');
      const value = point.pv ? JSON.stringify(point.pv.v) : '—';
      const quality = !point.current ? Homey.__('settings.stale')
        : point.invalid ? Homey.__('settings.invalid') : point.pv?.s === 0 ? Homey.__('settings.good')
          : point.pv?.s >= 100 && point.pv.s < 200 ? Homey.__('settings.uncertain', { status: point.pv.s })
            : String(point.pv?.s);
      for (const text of [`${point.channel}/${point.id}`, value, point.unit, quality,
        point.pv?.ts > 0 ? new Date(point.pv.ts).toLocaleString() : '—']) {
        tr.insertCell().textContent = text;
      }
    }
    document.getElementById('empty').hidden = devices.size > 0;
  }

  select.addEventListener('change', edit);
  document.getElementById('connection-form').addEventListener('submit', async event => {
    event.preventDefault();
    busy(true);
    status.textContent = Homey.__('setup.testing');
    try {
      const body = { id: select.value || undefined, clearPassword: document.getElementById('clearPassword').checked };
      for (const field of fields) body[field] = document.getElementById(field).value;
      body.recoveryDelay = document.getElementById('recoveryDelay').valueAsNumber;
      const result = await api('POST', '/connections', body);
      await loadConnections(result.id);
      status.textContent = Homey.__('setup.saved', { count: result.found });
    } catch (error) { status.textContent = errorText(error); }
    finally { busy(false); }
  });
  remove.addEventListener('click', () => {
    Homey.confirm(Homey.__('setup.confirm_delete'), async (error, confirmed) => {
      if (error || !confirmed) return;
      busy(true);
      try {
        await api('DELETE', `/connections/${encodeURIComponent(select.value)}`);
        await loadConnections('');
        status.textContent = '';
      } catch (error) { status.textContent = errorText(error); }
      finally { busy(false); }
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
  })]).catch(error => { document.getElementById('page-status').textContent = errorText(error); });
}
