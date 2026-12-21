HomeMatic devices through CCU-Jack.

Supports HmIP-SRH discovery, pairing, live state, battery, voltage, signal and tamper values, a live view of all device datapoints, and window handle Flow cards.
Supports HmIP-SLO with four illuminance readings and custom change Flow cards, and HmIP-STHO-A with temperature and humidity using Homey's standard Flow cards. Both include battery, low-battery alarm, voltage, signal strength and all discovered datapoints.
Requires CCU-Jack 2.4 or newer with REST and MQTT access. Configure a connection while pairing or in app settings.

Use Find CCUs during pairing or in app settings to locate CCU3 controllers on the same local network and fill suggested connection URLs. Rediscover a saved CCU by serial, review the address, then test and save without pairing devices again. Discovery does not verify CCU-Jack access; credentials and certificate trust are configured separately. Manual URLs remain supported.

Supports HmIP-SWDM-2 contact state, battery, voltage, signal and low-battery alarm. Its Contact state changed Flow card reports each received live opening/closing transition in order, including rapid changes with identical timestamps. Initial/retained state does not trigger this card; transitions not reported by the sensor or missed during an outage cannot be reconstructed.

Supports HmIP-SCI contact interfaces with live contact state, tamper alarm, battery estimate, low-battery alarm, voltage, signal and every discovered datapoint. Its Contact state changed Flow card preserves each received live opening/closing edge, including equal-timestamp bursts, without startup or reconnect triggers. CCU contact polarity and transmission settings determine the reported state.
