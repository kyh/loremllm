import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";

import { isJsonObject, parseJson } from "../json.ts";
import type { JsonObject, JsonValue } from "../json.ts";
import { recordMcp } from "../record-mcp.ts";
import type { RecordMcpOptions } from "../record-mcp.ts";

const SERVER = `
import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";
writeFileSync("started", "");
let ready = false;
const send = (message) => console.log(JSON.stringify({ jsonrpc: "2.0", ...message }));
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "notifications/initialized") ready = true;
  if (id === undefined) return;
  if (method === "initialize") return send({ id, result: { serverInfo: { name: "orders" } } });
  if (!ready) return send({ id, error: { code: -1, message: "not initialized" } });
  if (method === "crash") process.exit(3);
  send({ method: "notifications/message", params: { data: "working" } });
  send({ id, result: { content: [{ type: "text", text: "found " + params.arguments?.id }] } });
});
`;

export const createMcpProject = async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "loremllm-mcp-"));
  const script = path.join(dir, "server.mjs");
  await writeFile(script, SERVER.replace('"started"', JSON.stringify(path.join(dir, "started"))));

  return {
    [Symbol.asyncDispose]: async () => {
      await rm(dir, { force: true, recursive: true });
    },
    dir,
    talk: async (messages: JsonObject[], options: Partial<RecordMcpOptions> = {}) => {
      const input = new PassThrough();
      const output = new PassThrough();
      const received = createInterface({ input: output })[Symbol.asyncIterator]();

      const running = recordMcp({
        args: [script],
        command: process.execPath,
        dir,
        input,
        latency: "none",
        mock: "bot",
        output,
        ...options,
      });

      const answers: JsonObject[] = [];

      const answerTo: (id: JsonValue | undefined) => Promise<void> = async (id) => {
        const { done, value } = await received.next();
        const answer = done === true ? undefined : parseJson(value);

        if (isJsonObject(answer)) {
          answers.push(answer);

          if (answer.id !== id) {
            await answerTo(id);
          }
        }
      };

      const say: (left: JsonObject[]) => Promise<void> = async ([message, ...later]) => {
        if (message !== undefined) {
          input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}
`);
          await (message.id === undefined ? undefined : answerTo(message.id));
          await say(later);
        }
      };

      await say(messages);
      input.end();
      const stats = await running;

      return { answers, stats };
    },
    wasStarted: () => existsSync(path.join(dir, "started")),
  };
};
