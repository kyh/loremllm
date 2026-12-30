type Env = Record<string, string | undefined>;

export const processEnv: Env = process.env;

const read = (env: Env, name: string) => (env[name] === "" ? undefined : env[name]);

/** What the environment says about the hosted project, ahead of any saved login. */
export const hostedEnv = (env: Env) => ({
  apiUrl: (read(env, "LOREMLLM_API_URL") ?? "https://www.loremllm.com").replace(/\/+$/u, ""),
  configHome: read(env, "XDG_CONFIG_HOME"),
  key: read(env, "LOREMLLM_KEY"),
});
