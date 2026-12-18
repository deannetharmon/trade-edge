// @vitest-environment jsdom
// lib/entry-walk/__tests__/stepSetting.test.ts

import { beforeEach, describe, expect, it } from 'vitest';
import { LS_WALK_STEP_SECONDS, normalizeWalkStepSeconds, readWalkStepSeconds, writeWalkStepSeconds, WALK_STEP_SECONDS_DEFAULT } from '../stepSetting';

describe('walk step setting', () => {
  beforeEach(() => window.localStorage.clear());

  it('defaults to 45 seconds', () => expect(readWalkStepSeconds()).toBe(WALK_STEP_SECONDS_DEFAULT));
  it('keeps an allowed choice', () => { writeWalkStepSeconds(60); expect(readWalkStepSeconds()).toBe(60); });
  it('turns anything else into the default', () => {
    expect(normalizeWalkStepSeconds('7')).toBe(45);
    expect(normalizeWalkStepSeconds(null)).toBe(45);
    expect(normalizeWalkStepSeconds('abc')).toBe(45);
    window.localStorage.setItem(LS_WALK_STEP_SECONDS, '3');
    expect(readWalkStepSeconds()).toBe(45);
  });
  it('a throwing storage falls back to the default', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });
    try {
      expect(readWalkStepSeconds()).toBe(45);
      expect(() => writeWalkStepSeconds(30)).not.toThrow();
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
    }
  });
});
