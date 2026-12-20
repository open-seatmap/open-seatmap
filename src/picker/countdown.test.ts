import { afterEach, describe, expect, it, vi } from 'vitest';
import { startHoldCountdown } from './index';
import { T0S, rig } from './rig.test';

afterEach(() => vi.restoreAllMocks());
const ANSWER = { expiresAt: T0S + 600, now: T0S };

describe('startHoldCountdown', () => {
  it('counts from when the request was sent, by the service clock', () => {
    let device = 5_000;
    const start = startHoldCountdown({ now: () => device });
    device = 5_300;
    const count = start(ANSWER);
    expect(count.remainingSeconds()).toBe(600);
    expect(count.msUntilNextSecond()).toBe(700);
    device = 6_000;
    expect(count.remainingSeconds()).toBe(599);
    device = 5_000 + 599_000;
    expect(count.remainingSeconds()).toBe(1);
    device = 5_000 + 600_000;
    expect(count.remainingSeconds()).toBe(0);
    expect(count.msUntilNextSecond()).toBe(1000);
  });

  it('a device clock wrong by hours changes nothing', () => {
    let device = 9_999_999_999_999;
    const count = startHoldCountdown({ now: () => device })(ANSWER);
    expect(count.remainingSeconds()).toBe(600);
    device += 1_000;
    expect(count.remainingSeconds()).toBe(599);
  });

  it('a device clock set back gives the hold no time: the count never goes up', () => {
    let device = 10_000;
    const count = startHoldCountdown({ now: () => device })(ANSWER);
    device = 11_000;
    expect(count.remainingSeconds()).toBe(599);
    device = 10_500;
    expect(count.remainingSeconds()).toBe(599);
    device = 0;
    expect(count.remainingSeconds()).toBe(599);
  });

  it('an answer with no time left, or with times that are not numbers, reads 0', () => {
    const start = startHoldCountdown({ now: () => 0 });
    expect(start({ expiresAt: T0S, now: T0S }).remainingSeconds()).toBe(0);
    expect(start({ expiresAt: T0S - 5, now: T0S }).remainingSeconds()).toBe(0);
    expect(start({ expiresAt: Number.NaN, now: T0S }).remainingSeconds()).toBe(0);
  });

  it('with no clock handed over, the steady clock counts beside Date.now', () => {
    const date = vi.spyOn(Date, 'now').mockReturnValue(50_000);
    const steady = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    const count = startHoldCountdown()(ANSWER);
    date.mockReturnValue(40_000);
    steady.mockReturnValue(3_000);
    expect(count.remainingSeconds()).toBe(598);
  });

  it("handed on from the store's remainingSeconds less one, a count is never above the store's and never a second below it", async () => {
    const r = await rig({ mock: { latencyMs: 300 } });
    r.store.toggleSeat('S1-B-3');
    await r.advance(300);
    await r.advance(450);
    const left = r.state().remainingSeconds ?? 0;
    const count = startHoldCountdown({ now: () => Date.now() })({ expiresAt: left - 1, now: 0 });
    for (let step = 0; step < 40; step += 1) {
      const store = r.state().remainingSeconds ?? 0;
      expect(count.remainingSeconds()).toBeLessThanOrEqual(store);
      expect(count.remainingSeconds()).toBeGreaterThanOrEqual(store - 1);
      await r.advance(100);
    }
    vi.useRealTimers();
  });

  it('a clock that is a method of its options is called as one, by the store and by a countdown', async () => {
    const clock = {
      at: 5_000,
      now(): number {
        return this.at;
      },
    };
    // The clock stands still, so the store's count does too: were it read in any other way, Date.now would stand in.
    const r = await rig({ picker: clock });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    const left = r.state().remainingSeconds;
    expect(left).toBeGreaterThan(0);
    await r.advance(5_000);
    expect(r.state().remainingSeconds).toBe(left);
    const count = startHoldCountdown(clock)(ANSWER);
    clock.at = 6_000;
    expect(count.remainingSeconds()).toBe(599);
    r.store.stop();
    vi.useRealTimers();
  });

  it('an answer whose now alone is not a number has no time left', () => {
    const count = startHoldCountdown({ now: () => 0 })({ expiresAt: T0S + 600, now: Number.NaN });
    expect(count.remainingSeconds()).toBe(0);
    expect(count.msUntilNextSecond()).toBe(1000);
  });

  it('how long until the next second goes by the steady clock too', () => {
    const date = vi.spyOn(Date, 'now').mockReturnValue(50_000);
    const steady = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    const count = startHoldCountdown()(ANSWER);
    date.mockReturnValue(40_000);
    steady.mockReturnValue(3_300);
    expect(count.msUntilNextSecond()).toBe(700);
  });

  const broken = (): never => {
    throw new Error('no clock');
  };
  it.each([
    ['throws', broken],
    ['answers no number', () => Number.NaN],
  ])('where the clock a host hands over %s, Date.now stands in', (_how, now) => {
    const date = vi.spyOn(Date, 'now').mockReturnValue(50_000);
    const count = startHoldCountdown({ now })(ANSWER);
    expect(count.remainingSeconds()).toBe(600);
    date.mockReturnValue(52_000);
    expect(count.remainingSeconds()).toBe(598);
  });

  it.each([
    ['throws', broken],
    ['answers no number', () => Number.NaN],
  ])('where the steady clock %s, Date.now counts alone', (_how, now) => {
    const date = vi.spyOn(Date, 'now').mockReturnValue(50_000);
    vi.spyOn(performance, 'now').mockImplementation(now);
    const count = startHoldCountdown()(ANSWER);
    expect(count.remainingSeconds()).toBe(600);
    date.mockReturnValue(52_000);
    expect(count.remainingSeconds()).toBe(598);
  });
});
