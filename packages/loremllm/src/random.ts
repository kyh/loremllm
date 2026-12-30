/* oxlint-disable no-bitwise, operator-assignment, unicorn/prefer-code-point -- a hash and a generator are made of bit operations on code units */
import { isNumber } from "./guards.ts";
import type { Range } from "./types.ts";

const hash32 = (value: string, seed: number) => {
  let hash = 2_166_136_261 ^ seed;

  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16_777_619);
  }

  hash = Math.imul(hash ^ (hash >>> 16), 2_246_822_507);
  hash = Math.imul(hash ^ (hash >>> 13), 3_266_489_909);

  return (hash ^ (hash >>> 16)) >>> 0;
};

/** A short, stable id for `value`. */
export const hashText = (value: string) =>
  [0, 1, 2].map((seed) => hash32(value, seed).toString(36).padStart(7, "0")).join("");

export interface Random {
  /** The next number, from 0 up to but not including 1. */
  next: () => number;
  /** A whole number between the two, both included. */
  between: (min: number, max: number) => number;
  /** A value of the range. */
  within: (range: Range) => number;
  pick: <ITEM>(items: readonly ITEM[]) => ITEM | undefined;
}

/** The same `seed` gives the same numbers, on every machine. */
export const createRandom = (seed: string) => {
  let state = hash32(seed, 7);

  const next = () => {
    state = (state + 1_831_565_813) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };

  const between = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));

  const random: Random = {
    between,
    next,
    pick: (items) => items[Math.floor(next() * items.length)],
    within: (range) => (isNumber(range) ? range : between(range[0], range[1])),
  };

  return random;
};
