// Keep realtime updates, but do not leave the first read waiting on a stalled socket.
export function subscribeWithReadFallback({ subscribe, read, callback, onError, delayMs = 5000 }) {
  let active = true, realtimeReceived = false, reading = false;
  const fallback = async () => {
    if (!active || realtimeReceived || reading) return;
    reading = true;
    try {
      const records = await read();
      // A late HTTP response must never replace a newer realtime snapshot.
      if (active && !realtimeReceived) callback(records);
    } catch (error) { if (active && !realtimeReceived) onError?.(error); }
  };
  const timer = setTimeout(() => void fallback(), delayMs);
  const stop = subscribe((records) => {
    if (!active) return;
    realtimeReceived = true; clearTimeout(timer); callback(records);
  }, (error) => {
    if (!active) return;
    onError?.(error); void fallback();
  });
  return () => { active = false; clearTimeout(timer); stop(); };
}
