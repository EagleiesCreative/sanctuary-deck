// Countdown maths, kept pure so it can be tested. Times are epoch ms; `now` is passed in.
import type { Countdown } from "./types";

/** The next time the clock shows `hhmm` ("10:00"): today, or tomorrow if that time has passed. */
export function untilEndsAt(hhmm: string, now: number): number {
  const [h, m] = hhmm.split(":").map((n) => Number(n));
  const d = new Date(now);
  d.setHours(Number.isFinite(h) ? h : 0, Number.isFinite(m) ? m : 0, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** Milliseconds left; negative once it has run out (the display then counts up in red). */
export function countdownRemaining(c: Countdown, now: number): number {
  return c.running ? c.endsAt - now : c.remainingMs;
}

/** What a stopped countdown shows before it starts. */
function fullTime(c: Countdown, now: number): number {
  return c.mode === "until" ? untilEndsAt(c.untilTime, now) - now : c.durationMs;
}

export function startCountdown(c: Countdown, now: number): Countdown {
  if (c.running) return c;
  // "Until" always aims at the clock time. "For N minutes" carries on from a pause.
  const remaining = c.mode === "until" ? fullTime(c, now) : c.remainingMs > 0 ? c.remainingMs : c.durationMs;
  return { ...c, running: true, endsAt: now + remaining, remainingMs: remaining };
}

export function pauseCountdown(c: Countdown, now: number): Countdown {
  if (!c.running) return c;
  return { ...c, running: false, endsAt: 0, remainingMs: c.endsAt - now };
}

export function resetCountdown(c: Countdown, now: number): Countdown {
  return { ...c, running: false, endsAt: 0, remainingMs: fullTime(c, now) };
}

export function newCountdown(id: string, name = "Countdown"): Countdown {
  const durationMs = 5 * 60_000;
  return { id, name, mode: "duration", durationMs, untilTime: "10:00", running: false, endsAt: 0, remainingMs: durationMs, onStage: true, onAudience: false };
}
