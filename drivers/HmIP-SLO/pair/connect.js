'use strict';

const select = document.getElementById('connection');
const fieldset = document.getElementById('new-connection');
const status = document.getElementById('status');
const button = document.getElementById('continue');

Homey.setTitle(Homey.__('setup.title'));
Homey.emit('connections').then(connections => {
  for (const connection of [...connections, { id: '', name: Homey.__('setup.new_connection') }]) {
    const option = document.createElement('option');
    option.value = connection.id;
    option.textContent = connection.name;
    select.append(option);
  }
  fieldset.hidden = Boolean(select.value);
}).catch(error => { status.textContent = error.message; });

select.addEventListener('change', () => { fieldset.hidden = Boolean(select.value); });
document.getElementById('connection-form').addEventListener('submit', async event => {
  event.preventDefault();
  button.disabled = true;
  status.textContent = Homey.__('setup.testing');
  try {
    let id = select.value;
    if (!id) {
      const config = {};
      for (const key of ['name', 'restUrl', 'mqttUrl', 'username', 'password', 'ca']) {
        config[key] = document.getElementById(key).value;
      }
      id = (await Homey.emit('save_connection', config)).id;
      document.getElementById('password').value = '';
    }
    await Homey.emit('select_connection', id);
    await Homey.showView('list_devices');
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
