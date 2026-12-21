HomeMatic IP sensors through CCU-Jack on a local CCU3.

Supports HmIP-SRH discovery, pairing, live state, battery, voltage, signal and tamper values, a live view of all device datapoints, and window handle Flow cards.
Supports HmIP-SLO with four illuminance readings and custom change Flow cards, and HmIP-STHO-A with temperature and humidity using Homey's standard Flow cards. Both include battery, low-battery alarm, voltage, signal strength and all discovered datapoints.
Requires CCU-Jack 2.4 or newer with REST and MQTT access. Configure a connection while pairing or in app settings.

Supports HmIP-SWDM-2 contact state, battery, voltage, signal and optional tamper values. Its Contact state changed Flow card reports each received live opening/closing transition in order, including rapid changes with identical timestamps. Initial/retained state does not trigger this card; transitions not reported by the sensor or missed during an outage cannot be reconstructed.
