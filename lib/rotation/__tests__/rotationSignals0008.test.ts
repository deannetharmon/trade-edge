import { describe, expect, it } from 'vitest';
import { aboveStreak, trendBrokeSince } from '../rotationSignals';

const flat = Array.from({ length: 200 }, () => 100);
const days = (n: number, start = '2025-01-01') => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${start}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));

describe('ROTATION-0008 trend helpers', () => {
  it('counts closes in a row above the average by the buffer', () => {
    expect(aboveStreak([...flat, 103, 104], 2)).toBe(2);
    expect(aboveStreak([...flat, 103, 101], 2)).toBe(0);
    expect(aboveStreak([...flat, 101, 104], 2)).toBe(1);
    expect(aboveStreak(flat.slice(0, 150), 2)).toBeNull();
  });
  it('finds a confirmed break since a date, and not one before it', () => {
    const closes = [...flat, 96, 95, 99, 104, 105];
    const d = days(closes.length);
    expect(trendBrokeSince(closes, d, d[200], 2, 2)).toBe(true);
    expect(trendBrokeSince(closes, d, d[204], 2, 2)).toBe(true); // the scan starts a week earlier
    const late = days(closes.length + 20);
    expect(trendBrokeSince([...closes, ...Array.from({ length: 20 }, () => 106)], late, late[204 + 12], 2, 2)).toBe(false);
  });
  it('needs the full confirmation, and enough history', () => {
    const one = [...flat, 96, 104];
    expect(trendBrokeSince(one, days(one.length), days(one.length)[200], 2, 2)).toBe(false);
    expect(trendBrokeSince(flat.slice(0, 100), days(100), '2025-01-01', 2, 2)).toBeNull();
  });
});
