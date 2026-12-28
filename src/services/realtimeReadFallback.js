// Keep realtime updates, recover stalled sockets with periodic HTTP reads,
// and re-sync immediately when mobile/desktop tabs resume from background.
export function subscribeWithReadFallback({
  subscribe,
  read,
  callback,
  onError,
  delayMs = 5000,
  pollMs = 8000,
  resumeThrottleMs = 1500,
  listenResumeEvents = true
}) {
  let active = true;
  let realtimeReceived = false;
  let realtimeSeq = 0;
  let reading = false;
  let lastReadStartedAt = 0;
  let pollTimer = null;

  const schedulePoll = () => {
    clearTimeout(pollTimer);
    if (!active || realtimeReceived || !(pollMs > 0)) return;
    pollTimer = setTimeout(() => {
      if (!active || realtimeReceived) return;
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      if (hidden) {
        schedulePoll();
        return;
      }
      void performRead({ allowWhenRealtime: false }).finally(schedulePoll);
    }, pollMs);
  };

  const performRead = async ({ allowWhenRealtime = false } = {}) => {
    if (!active || reading || (!allowWhenRealtime && realtimeReceived)) return null;
    reading = true;
    lastReadStartedAt = Date.now();
    const seqAtStart = realtimeSeq;
    try {
      const records = await read();
      // A late HTTP response must never replace a newer realtime snapshot.
      if (active && seqAtStart === realtimeSeq && (allowWhenRealtime || !realtimeReceived)) {
        callback(records);
        return records;
      }
      return null;
    } catch (error) {
      if (active && seqAtStart === realtimeSeq && (allowWhenRealtime || !realtimeReceived)) {
        onError?.(error);
      }
      return null;
    } finally {
      reading = false;
    }
  };

  const timer = setTimeout(() => {
    void performRead({ allowWhenRealtime: false }).finally(schedulePoll);
  }, delayMs);

  const onResume = () => {
    if (!active) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (Date.now() - lastReadStartedAt < resumeThrottleMs) return;
    void performRead({ allowWhenRealtime: true });
  };

  if (listenResumeEvents && typeof window !== 'undefined') {
    window.addEventListener('focus', onResume);
    window.addEventListener('pageshow', onResume);
    window.addEventListener('online', onResume);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onResume);
    }
  }

  const stop = subscribe(
    (records) => {
      if (!active) return;
      realtimeReceived = true;
      realtimeSeq += 1;
      clearTimeout(timer);
      clearTimeout(pollTimer);
      callback(records);
    },
    (error) => {
      if (!active) return;
      realtimeReceived = false;
      onError?.(error);
      void performRead({ allowWhenRealtime: true }).finally(schedulePoll);
    }
  );

  const cleanup = () => {
    active = false;
    clearTimeout(timer);
    clearTimeout(pollTimer);
    if (listenResumeEvents && typeof window !== 'undefined') {
      window.removeEventListener('focus', onResume);
      window.removeEventListener('pageshow', onResume);
      window.removeEventListener('online', onResume);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onResume);
      }
    }
    stop();
  };
  cleanup.refresh = () => performRead({ allowWhenRealtime: true });
  return cleanup;
}
