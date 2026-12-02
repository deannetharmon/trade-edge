import { describe, expect, it } from 'vitest';
import { probBaseAtLeast, probFundAtLeast, probMixAtLeast } from '../rotationOutlook';

describe('ROTATION-0009: a split position', () => {
  it('all in the leveraged fund matches the leveraged fund model, all in the 1x fund matches the 1x model', () => {
    expect(probMixAtLeast(1.5, 1, 3, 32, 0, 126)).toBeCloseTo(probFundAtLeast(1.5, 3, 32, 0, 126), 4);
    expect(probMixAtLeast(1.5, 0, 3, 32, 0, 126)).toBeCloseTo(probBaseAtLeast(1.5, 32, 0, 126), 4);
  });
  it('half and half sits between the two, and chances fall as the target rises', () => {
    const lev = probFundAtLeast(1.52, 3, 32, 0, 126); const one = probBaseAtLeast(1.52, 32, 0, 126); const mix = probMixAtLeast(1.52, 0.5, 3, 32, 0, 126);
    expect(mix).toBeGreaterThanOrEqual(Math.min(lev, one)); expect(mix).toBeLessThanOrEqual(Math.max(lev, one));
    expect(probMixAtLeast(1.2, 0.5, 3, 32, 0, 126)).toBeGreaterThan(probMixAtLeast(1.8, 0.5, 3, 32, 0, 126));
  });
  it('a target of today\'s value is about a coin flip or a little under, never above 1', () => {
    const p = probMixAtLeast(1, 0.5, 3, 32, 0, 126);
    expect(p).toBeGreaterThan(0.3); expect(p).toBeLessThan(0.6);
  });
});
