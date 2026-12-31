import { recordingSchema } from "@loremllm/record/recording";

import { parseJson } from "./json.ts";
import { serializeMock } from "./mock-schema.ts";
import { mockFromRecordings } from "./recorded/mock.ts";

/** One file from `loremllm/recordings`. */
export interface RecordingFile {
  name: string;
  text: string;
}

/**
 * A mock as JSON from the files `loremllm record` saved, the way `loremllm promote` writes one. It
 * reads no disk, so it runs in a browser.
 */
export const mockFromFiles = async (slug: string, files: RecordingFile[]) => {
  const recordings = files.map(({ name, text }) => {
    const { data } = recordingSchema.safeParse(parseJson(text));

    if (data === undefined) {
      throw new Error(`${name} isn't a recording.`);
    }

    return data.exchanges;
  });

  const mock = await mockFromRecordings(slug, recordings);

  if (mock.scenarios.length === 0 && mock.mcp === undefined) {
    throw new Error("There's no reply in these recordings to make a mock from.");
  }

  return serializeMock(mock);
};
