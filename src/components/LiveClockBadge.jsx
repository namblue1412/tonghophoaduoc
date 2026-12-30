import React, { useState, useEffect, memo } from 'react';
import {
  computeLiveReactionSeconds,
  evaluateCheckpoint,
  formatDurationClock,
  formatRelativeCountdown
} from '../domain/labWorkbench.js';

/**
 * Isolated 1-second timer text component.
 * Subscribes to a 1s interval ONLY when `reactionTimer.status === 'running'`,
 * preventing 200+ experiment cards on the dashboard from re-rendering every second.
 */
export const LiveReactionTimerText = memo(function LiveReactionTimerText({
  reactionTimer,
  mode = 'hms' // 'hms' | 'hours'
}) {
  const isRunning = reactionTimer?.status === 'running';
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isRunning) return;
    const tick = () => setNowMs(Date.now());
    tick();
    const id = setInterval(tick, 1000);
    const onVis = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') tick();
    };
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [isRunning, reactionTimer?.lastStartTime]);

  const secs = computeLiveReactionSeconds(reactionTimer, isRunning ? nowMs : Date.now());
  if (mode === 'hours') {
    if (!secs) return <span>0g</span>;
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    return <span>{h > 0 ? `${h}g${m > 0 ? ` ${m}p` : ''}` : `${m}p`}</span>;
  }
  return <span>{formatDurationClock(secs)}</span>;
});

/**
 * Isolated live checkpoint countdown chip.
 */
export const LiveCheckpointStatusText = memo(function LiveCheckpointStatusText({
  checkpoint,
  reactionTimer
}) {
  const isActive = Boolean(checkpoint && !checkpoint.completedAt);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isActive) return;
    const tick = () => setNowMs(Date.now());
    const id = setInterval(tick, 1000);
    const onVis = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') tick();
    };
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [isActive, checkpoint?.id, checkpoint?.dueAt, reactionTimer?.status]);

  if (!checkpoint) return null;
  const ev = evaluateCheckpoint(checkpoint, reactionTimer, nowMs);
  if (ev.state === 'completed') return <span>Đã xong</span>;
  if (ev.isOverdue) return <span>Quá hạn {formatRelativeCountdown(ev.overdueSeconds)}</span>;
  if (ev.state === 'paused') return <span>Tạm dừng (còn {formatRelativeCountdown(ev.remainingSeconds)})</span>;
  return <span>Còn {formatRelativeCountdown(ev.remainingSeconds)}</span>;
});
