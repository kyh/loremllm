import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import { z } from "zod";

import type { CliContext } from "./context.ts";
import { hostedEnv, processEnv } from "./env.ts";
import { CliError } from "./load.ts";

const savedLogins = z.record(
  z.string(),
  z.object({ current: z.string(), keys: z.record(z.string(), z.string()) }),
);

type SavedLogins = z.infer<typeof savedLogins>;

export const settingsOf = ({ env = processEnv }: Pick<CliContext, "env">) => hostedEnv(env);

const credentialsFile = (context: CliContext) =>
  path.join(
    settingsOf(context).configHome ?? path.join(homedir(), ".config"),
    "loremllm",
    "credentials.json",
  );

const readLogins = async (file: string) => {
  try {
    return savedLogins.parse(JSON.parse(await readFile(file, "utf-8")));
  } catch {
    const none: SavedLogins = {};

    return none;
  }
};

/** Saves a project's key for this user of the machine alone, and makes that project the default. */
export const saveLogin = async (context: CliContext, project: string, key: string) => {
  const file = credentialsFile(context);
  const { apiUrl } = settingsOf(context);
  const logins = await readLogins(file);

  logins[apiUrl] = { current: project, keys: { ...logins[apiUrl]?.keys, [project]: key } };
  await mkdir(path.dirname(file), { mode: 0o700, recursive: true });
  await writeFile(file, `${JSON.stringify(logins, null, 2)}\n`, { mode: 0o600 });
  // WARNING: writeFile's mode only applies to a file it creates.
  await chmod(file, 0o600);

  return file;
};

/** `LOREMLLM_KEY`, or the saved login for the config's project, or for the last project logged in to. */
export const findKey = async (context: CliContext, project: string | undefined) => {
  const { apiUrl, key } = settingsOf(context);

  if (key !== undefined) {
    return key;
  }

  const logins = await readLogins(credentialsFile(context));
  const login = logins[apiUrl];
  const saved = login?.keys[project ?? login.current];

  if (saved === undefined) {
    throw new CliError(
      project === undefined
        ? "You're not logged in. Run `loremllm login`, or set LOREMLLM_KEY."
        : `You're not logged in to ${project}. Run \`loremllm login\` and approve it for that project, or set LOREMLLM_KEY.`,
    );
  }

  return saved;
};
