import type { Random } from "./random.ts";
import type { LoremOptions, Range } from "./types.ts";

const LATIN =
  "ad adipisicing aliqua aliquip amet anim aute cillum commodo consectetur consequat culpa cupidatat deserunt do dolor dolore duis ea eiusmod elit enim esse est et eu ex excepteur exercitation fugiat id in incididunt ipsum irure labore laboris laborum lorem magna minim mollit nisi non nostrud nulla occaecat officia pariatur proident qui quis reprehenderit sint sit sunt tempor ullamco ut velit veniam voluptate".split(
    " ",
  );

const SENTENCE_WORDS: Range = [6, 14];
const PARAGRAPH_SENTENCES: Range = [3, 6];

const times = <ITEM>(count: number, make: () => ITEM) => Array.from({ length: count }, make);

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** Filler text: a number of words, sentences or paragraphs. Two sentences when none is given. */
export const generateLorem = (options: LoremOptions, random: Random) => {
  const vocabulary =
    options.vocabulary === undefined || options.vocabulary.length === 0
      ? LATIN
      : options.vocabulary;

  const words = (range: Range) =>
    times(random.within(range), () => random.pick(vocabulary) ?? "").join(" ");

  const sentences = (range: Range) =>
    times(random.within(range), () => `${capitalize(words(SENTENCE_WORDS))}.`).join(" ");

  if (options.paragraphs !== undefined) {
    return times(random.within(options.paragraphs), () =>
      sentences(options.sentences ?? PARAGRAPH_SENTENCES),
    ).join("\n\n");
  }

  if (options.words !== undefined) {
    return words(options.words);
  }

  return sentences(options.sentences ?? 2);
};
