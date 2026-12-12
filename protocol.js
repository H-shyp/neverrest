export const SERVICE = '3b3426e0-8ca0-41f2-b363-f9d6224fe811';
export const DATA = '3b3426e1-8ca0-41f2-b363-f9d6224fe811';
export const CONTROL = '3b3426e2-8ca0-41f2-b363-f9d6224fe811';
export const TYPE = Object.freeze({live: 1, record: 2, end: 3});
const VERSION = 1;

export function decode(view) {
  if (view.byteLength !== 20 || view.getUint8(1) !== VERSION) {
    throw new Error('Das Bluetooth-Protokoll passt nicht zur App.');
  }
  const type = view.getUint8(0);
  const seq = view.getUint32(2, true);
  const time = view.getUint32(6, true);
  const stream = view.getUint32(16, true);
  if (!stream || !Object.values(TYPE).includes(type)) throw new Error('Ungültige Bluetooth-Daten.');
  if (type === TYPE.end) return {type, seq, first: time, stream};
  const bpm = view.getUint8(10);
  const motion = view.getUint16(11, true);
  const battery = view.getUint8(13);
  const mv = view.getUint16(14, true);
  return {
    type, stream, seq, time,
    bpm: bpm || null,
    motion: motion === 65535 ? null : motion,
    battery: battery <= 100 ? battery : null,
    mv: mv || null,
  };
}

export function command(op, value, stream = 0) {
  const view = new DataView(new ArrayBuffer(10));
  view.setUint8(0, op);
  view.setUint8(1, VERSION);
  view.setUint32(2, value, true);
  view.setUint32(6, stream, true);
  return view.buffer;
}
