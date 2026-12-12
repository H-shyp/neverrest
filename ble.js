import {SERVICE, DATA, CONTROL, TYPE, command, decode} from './protocol.js';

export function driver({onState, onFrame, onError}) {
  let device, data, control, attempt, retry;
  let active = false;
  let generation = 0;
  let retryIndex = 0;
  const delays = [1000, 2500, 5000, 10000, 20000, 30000];

  function frame(event) {
    try {
      onFrame(decode(event.target.value));
    } catch (error) {
      onError(error);
    }
  }

  function disconnected() {
    data?.removeEventListener('characteristicvaluechanged', frame);
    data = control = null;
    if (!active) return;
    if (attempt) {
      onState('retry', device);
      return;
    }
    schedule();
  }

  function schedule() {
    clearTimeout(retry);
    onState('retry', device);
    retry = setTimeout(() => attach().catch(() => {}), delays[Math.min(retryIndex++, delays.length - 1)]);
  }

  async function attach() {
    if (!active || attempt) return;
    const token = generation;
    const selected = device;
    attempt = token;
    onState('connecting', selected);
    try {
      const server = await selected.gatt.connect();
      const service = await server.getPrimaryService(SERVICE);
      const notify = await service.getCharacteristic(DATA);
      const writer = await service.getCharacteristic(CONTROL);
      if (token !== generation) return;
      data = notify;
      control = writer;
      data.addEventListener('characteristicvaluechanged', frame);
      await data.startNotifications();
      if (token !== generation || !selected.gatt.connected) throw new Error('Bluetooth-Verbindung unterbrochen.');
      retryIndex = 0;
      onState('attached', selected);
    } catch (error) {
      if (token !== generation) return;
      onError(error);
      data?.removeEventListener('characteristicvaluechanged', frame);
      data = control = null;
      if (selected.gatt.connected) selected.gatt.disconnect();
      if (active && retryIndex < delays.length) schedule();
      else onState('idle', selected);
      throw error;
    } finally {
      if (token === generation) attempt = null;
      else if (selected !== device || !active) selected.gatt.disconnect();
    }
  }

  function select(selected) {
    stop();
    device = selected;
    active = true;
    retryIndex = 0;
    device.addEventListener('gattserverdisconnected', disconnected);
    return attach();
  }

  function stop() {
    generation++;
    active = false;
    attempt = null;
    clearTimeout(retry);
    data?.removeEventListener('characteristicvaluechanged', frame);
    data = control = null;
    if (device) {
      device.removeEventListener('gattserverdisconnected', disconnected);
      if (device.gatt.connected) device.gatt.disconnect();
    }
    device = null;
  }

  return {
    supported: () => Boolean(globalThis.isSecureContext && navigator.bluetooth),
    async choose() {
      const chosen = await navigator.bluetooth.requestDevice({filters: [{services: [SERVICE]}]});
      await select(chosen);
    },
    async resume(id) {
      if (!id || !navigator.bluetooth?.getDevices) return false;
      const known = (await navigator.bluetooth.getDevices()).find(item => item.id === id);
      if (!known || active) return false;
      await select(known);
      return true;
    },
    async history(since) {
      const writer = control;
      if (!writer) throw new Error('Das Armband ist gerade nicht verbunden.');
      await writer.writeValueWithResponse(command(1, Math.floor(Date.now() / 1000)));
      if (writer !== control) throw new Error('Bluetooth-Verbindung unterbrochen.');
      await writer.writeValueWithResponse(command(2, since?.seq || 0, since?.stream || 0));
    },
    stop,
  };
}
