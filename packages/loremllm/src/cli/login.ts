import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { z } from "zod";

import { callApi } from "./api.ts";
import type { CliContext } from "./context.ts";
import { saveLogin, settingsOf } from "./credentials.ts";
import { CliError, findConfig } from "./load.ts";

const POLL_MS = 2000;

const GIVE_UP_MS = 10 * 60_000;

const claimed = z.discriminatedUnion("status", [
  z.object({ key: z.string(), project: z.string(), status: z.literal("approved") }),
  z.object({ status: z.literal("pending") }),
]);

const OPENERS = new Map<string, [string, ...string[]]>([
  ["darwin", ["open"]],
  ["win32", ["rundll32", "url.dll,FileProtocolHandler"]],
]);

const openBrowser = (url: string) => {
  const [command, ...args] = OPENERS.get(process.platform) ?? ["xdg-open"];
  const child = spawn(command, [...args, url], { detached: true, stdio: "ignore" });

  child.on("error", () => {
    child.unref();
  });
  child.unref();
};

const claim = async (context: CliContext, secret: string, giveUpAt: number) => {
  const answer = await callApi(
    context,
    { body: { secret }, method: "POST", path: "/login" },
    claimed,
  );

  if (answer.status === "approved") {
    return answer;
  }

  if (Date.now() > giveUpAt) {
    throw new CliError("Nobody approved the login. Run `loremllm login` again.");
  }

  await sleep(POLL_MS, undefined, { signal: context.signal });

  return await claim(context, secret, giveUpAt);
};

/** Shows a page to approve this machine on, and saves the key it is given. */
export const login = async (args: string[], context: CliContext) => {
  const { values } = parseArgs({
    allowNegative: true,
    args,
    options: {
      browser: { default: true, type: "boolean" },
      config: { type: "string" },
      name: { default: hostname(), type: "string" },
    },
  });

  const { project } = await findConfig(context.cwd, values.config);
  const secret = randomBytes(32).toString("base64url");
  const request = createHash("sha256").update(secret).digest("hex");
  const query = new URLSearchParams({ name: values.name.slice(0, 100), request });
  const url = `${settingsOf(context).apiUrl}/dashboard/cli?${query.toString()}`;
  const code = `${request.slice(0, 4)}-${request.slice(4, 8)}`.toUpperCase();

  context.write(`Approve this login in your browser:\n\n  ${url}\n\nIt shows the code ${code}.\n`);

  if (values.browser) {
    openBrowser(url);
  }

  const answer = await claim(context, secret, Date.now() + GIVE_UP_MS);
  const file = await saveLogin(context, answer.project, answer.key);
  context.write(`\nLogged in to ${answer.project}. The key is in ${file}.\n`);

  if (project !== undefined && project !== answer.project) {
    context.write(
      `This config is for ${project}, which you're still not logged in to. Run \`loremllm login\` again and pick it in the browser.\n`,
    );

    return 1;
  }

  return 0;
};
