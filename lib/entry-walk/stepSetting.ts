// lib/entry-walk/stepSetting.ts
//
// WALK-FOLLOW-0001: how long "Walk the price" waits at each price. Default 45 seconds (the course says 30-60 seconds per penny; the
// 12/1 sign-off's 2-3 minutes came from one coach answer, not a course rule). The trader can change it; it is kept in localStorage.
// Every read and write is wrapped: storage can be missing or throw, and the default then applies.

export const WALK_STEP_SECONDS_OPTIONS = [15, 30, 45, 60, 90, 120] as const;
export const WALK_STEP_SECONDS_DEFAULT = 45;
export const LS_WALK_STEP_SECONDS = 'te-walk-step-seconds';

/** A stored or typed value becomes one of the allowed options; anything else is the default. */
export function normalizeWalkStepSeconds(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  return (WALK_STEP_SECONDS_OPTIONS as readonly number[]).includes(n) ? n : WALK_STEP_SECONDS_DEFAULT;
}

export function readWalkStepSeconds(): number {
  try { return normalizeWalkStepSeconds(window.localStorage.getItem(LS_WALK_STEP_SECONDS)); } catch { return WALK_STEP_SECONDS_DEFAULT; }
}

export function writeWalkStepSeconds(seconds: number): void {
  try { window.localStorage.setItem(LS_WALK_STEP_SECONDS, String(normalizeWalkStepSeconds(seconds))); } catch { /* the default applies next time */ }
}
