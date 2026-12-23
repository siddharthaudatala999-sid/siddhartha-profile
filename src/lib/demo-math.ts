/** Projects that have a demo. The others keep their preview image. */
export const DEMOS: readonly string[] = ['covalenbridge', 'nirman', 'artha-ai', 'niyat'];

// Shared by the build (first state in the HTML) and the browser (after a press), so both always agree.

/** Nirman: the text that gets a fingerprint. Same idea as the real gateway: SHA-256 of the exact payload. */
export const slip = (usd: number) => `{"action":"invite_test_users","people":40,"spend_usd":${usd}}`;

/** 64 stripes from the first 16 digits of a fingerprint, one per bit. Drawn in a 320 x 40 box. */
export const stripes = (hex: string) =>
  [...hex.slice(0, 16)]
    .flatMap((d) => [8, 4, 2, 1].map((bit) => parseInt(d, 16) & bit))
    .map((on, i) => (on ? `M${i * 5} 0h5v40h-5z` : ''))
    .join('');

/** Artha AI: scores of random ideas, in standard deviations. One try in 20 passes the usual bar by luck. */
export const USUAL = 1.645; // 5 % for one idea
export const RAISED = 2.69; // 5 % for fourteen ideas together (0.05 / 14 each)
/** Height of a score in a chart that is 150 high and runs from -2.6 to 3.2. */
export const scoreY = (z: number) => +((3.2 - Math.max(-2.5, Math.min(3.15, z))) * 25.86).toFixed(1);

/** Niyat: a month is 100 wide, so one unit is ten cents. */
export const LIMIT = 10;
export const money = (usd: number) => `$${usd.toFixed(2)}`;
