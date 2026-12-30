import type { Choice } from "../types.ts";

/** The different replies among `replies`, each weighted by how often it came back. */
export const weighReplies = <PART, CONTEXT>(
  replies: PART[][],
  isCounted: (part: PART) => boolean,
) =>
  [...Map.groupBy(replies, (reply) => JSON.stringify(reply.filter(isCounted))).values()].flatMap(
    ([reply, ...same]) => {
      const choice: Choice<PART, CONTEXT>[] =
        reply === undefined ? [] : [{ reply, weight: same.length + 1 }];

      return choice;
    },
  );
