import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LIMIT, money, RAISED, scoreY, slip, stripes, USUAL } from '../../src/lib/demo-math';

/** Chance that one random score is above z (Abramowitz and Stegun 26.2.17, error below 1e-7). */
const above = (z: number) => {
  const t = 1 / (1 + 0.2316419 * z);
  return (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
};
const oneOf14 = (z: number) => 1 - (1 - above(z)) ** 14;

describe('the numbers behind the project demos', () => {
  it('Artha AI: the sentences about luck are true', () => {
    expect(above(USUAL)).toBeCloseTo(0.05, 4); // the usual bar: 1 in 20 for one idea
    expect(oneOf14(USUAL)).toBeGreaterThan(0.48); // "About half get lucky."
    expect(oneOf14(USUAL)).toBeLessThan(0.52);
    expect(oneOf14(RAISED)).toBeCloseTo(0.05, 2); // "Luck fools even the raised bar in 1 of 20 draws."
  });

  it('Artha AI: a higher score is drawn higher, and both bars are inside the chart', () => {
    expect(scoreY(RAISED)).toBeLessThan(scoreY(USUAL));
    for (const z of [-9, -2.5, 0, USUAL, RAISED, 9]) {
      expect(scoreY(z)).toBeGreaterThanOrEqual(0);
      expect(scoreY(z)).toBeLessThanOrEqual(150);
    }
  });

  it('Nirman: one dollar more gives another fingerprint and another picture', () => {
    const print = (usd: number) => createHash('sha256').update(slip(usd)).digest('hex');
    expect(JSON.parse(slip(50))).toEqual({ action: 'invite_test_users', people: 40, spend_usd: 50 });
    expect(print(50)).not.toBe(print(51));
    expect(stripes(print(50))).not.toBe(stripes(print(51)));
    expect(stripes('8000000000000001')).toBe('M0 0h5v40h-5zM315 0h5v40h-5z'); // first and last of 64 stripes
  });

  it('Niyat: a month is ten dollars', () => {
    expect(LIMIT).toBe(10);
    expect(money(0)).toBe('$0.00');
    expect(money(9.95)).toBe('$9.95');
  });
});
