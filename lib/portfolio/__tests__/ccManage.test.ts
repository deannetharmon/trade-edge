import { describe, it, expect } from 'vitest';
import { ccManageView } from '../ccManage';

describe('ccManageView', () => {
  it('HOLD when out of the money', () => {
    const v = ccManageView({ strike: 84, stockPrice: 81.5, cost: 70, contracts: 1, creditPerShare: 1.29, buybackPerShare: 0.8 });
    expect(v.state).toBe('hold');
    expect(v.moneyness).toBe('Out of the money $2.50');
    expect(v.buyBackNet).toBe(49);
  });
  it('DECIDE when in the money, shows called-away result and buy-back net (KO mock)', () => {
    const v = ccManageView({ strike: 63, stockPrice: 63.4, cost: 60, contracts: 1, creditPerShare: 0.42, buybackPerShare: 0.55 });
    expect(v.state).toBe('decide');
    expect(v.moneyness).toBe('In the money $0.40');
    expect(v.ifCalled).toBe(342);
    expect(v.buyBackNet).toBe(-13);
  });
  it('locked loss when strike is below cost (METU mock)', () => {
    const v = ccManageView({ strike: 24, stockPrice: 21.97, cost: 26.94, contracts: 1, creditPerShare: 0.3, buybackPerShare: 0.2 });
    expect(v.state).toBe('locked');
    expect(v.ifCalled).toBe(-264);
    expect(v.moneyness).toBe('Below your cost: $264 loss if called');
  });
  it('unknown cost never invents a result', () => {
    const v = ccManageView({ strike: 24, stockPrice: 21.97, cost: null, contracts: 1, creditPerShare: 0.3, buybackPerShare: 0.2 });
    expect(v.state).toBe('hold');
    expect(v.ifCalled).toBeNull();
  });
});
