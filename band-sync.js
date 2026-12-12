import {driver} from './ble.js';
import {TYPE} from './protocol.js';

export function bandSync({log, onLink, onLive, onStatus, onError}) {
  let link = 'idle', device, job, retry, retryCount = 0;
  let writes = Promise.resolve();
  const storageError = () => onError('Der Browser konnte Messwerte nicht speichern.');
  const schedule = (operation) => {
    const result = writes.then(operation);
    writes = result.catch(storageError);
    return result;
  };

  function cancel() {
    clearTimeout(job?.timer);
    clearTimeout(retry);
    retry = null;
    job = null;
  }

  function retryHistory(current, message) {
    if (job !== current) return;
    cancel();
    const repeating = retryCount++ < 3;
    onStatus({syncing: false, note: message + (repeating ? ' Die App versucht es erneut.' : '')});
    if (repeating) retry = setTimeout(sync, 1500);
  }

  function watchdog(current) {
    clearTimeout(current.timer);
    current.timer = setTimeout(() => retryHistory(current, 'Der Verlauf wurde nur teilweise übertragen.'), 11000);
  }

  async function sync() {
    if (link !== 'attached' || job) return;
    clearTimeout(retry);
    retry = null;
    const current = job = {id: device.id, history: [], live: [], started: false};
    onStatus({syncing: true, note: 'Verlauf wird geladen …'});
    try {
      await writes;
      const db = await log;
      current.since = db ? (await db.status(current.id)).cursor : null;
      if (job !== current) return;
      current.started = true;
      watchdog(current);
      await ble.history(current.since);
    } catch {
      retryHistory(current, 'Der Verlauf konnte gerade nicht geladen werden.');
    }
  }

  async function finish(end, current) {
    clearTimeout(current.timer);
    current.finishing = true;
    const rows = current.history.filter(row => row.stream === end.stream);
    const since = current.since?.stream === end.stream && current.since.seq <= end.seq ? current.since.seq : 0;
    const first = Math.max(since + 1, end.first);
    const complete = rows.length === end.seq - first + 1 && rows.every((row, i) => row.seq === first + i);
    const next = complete ? {stream: end.stream, seq: end.seq} : null;
    if (next) {
      for (const row of current.live) {
        if (row.time && row.stream === next.stream && row.seq === next.seq + 1) next.seq++;
      }
    }
    try {
      const status = await schedule(async () => {
        const db = await log;
        if (!db) throw new Error('IndexedDB');
        await db.persist(current.id, rows, next);
        if (complete) await db.trim(current.id);
        return db.status(current.id);
      });
      if (job !== current) return;
      onStatus({changed: true, count: status.count, unknown: status.unknown});
      if (!complete) {
        retryHistory(current, 'Ein Teil der Messwerte fehlt noch.');
        return;
      }
      job = null;
      retryCount = 0;
      const prefix = rows.length ? rows.length.toLocaleString('de-DE') + ' Messpunkte nachgeladen.' : 'Verlauf ist auf dem aktuellen Stand.';
      const expired = first > since + 1 && end.seq >= end.first;
      onStatus({
        syncing: false, at: Date.now(),
        note: prefix + (expired ? ' Ältere Messpunkte liegen außerhalb des Armband-Speichers.' : ''),
      });
    } catch {
      if (job !== current) return;
      cancel();
      onStatus({syncing: false, note: 'Der Verlauf konnte nicht gespeichert werden.'});
    }
  }

  const ble = driver({
    onState(next, selected) {
      link = next;
      device = selected;
      cancel();
      onLink(next, selected);
      if (next === 'attached') {
        retryCount = 0;
        sync();
      }
    },
    onFrame(frame) {
      if (link !== 'attached') return;
      if (frame.type === TYPE.live) {
        onLive(frame);
        const id = device.id;
        const duringHistory = Boolean(job);
        if (job && !job.finishing) job.live.push(frame);
        schedule(async () => {
          const db = await log;
          if (!db) throw new Error('IndexedDB');
          const status = await db.status(id);
          const cursor = status.cursor;
          const next = !duringHistory && frame.time && cursor?.stream === frame.stream && cursor.seq + 1 === frame.seq
            ? {stream: frame.stream, seq: frame.seq} : null;
          await db.persist(id, [frame], next);
          if (device?.id !== id) return;
          const updated = await db.status(id);
          if (device?.id !== id) return;
          onStatus({changed: true, count: updated.count, unknown: updated.unknown});
          if (!duringHistory && cursor && (cursor.stream !== frame.stream || frame.seq > cursor.seq + 1) && !job && !retry) sync();
        }).catch(() => {});
        return;
      }
      if (!job?.started || job.finishing) return;
      if (frame.type === TYPE.record) {
        job.history.push(frame);
        watchdog(job);
      } else {
        finish(frame, job);
      }
    },
    onError(error) { onError(error.message); },
  });

  return {
    supported: ble.supported, choose: ble.choose, resume: ble.resume,
    sync() { retryCount = 0; return sync(); },
    async stop() {
      const pending = writes;
      ble.stop();
      cancel();
      link = 'idle';
      device = null;
      onLink('idle');
      await pending;
    },
  };
}
