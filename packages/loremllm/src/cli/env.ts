type Env = Record<string, string | undefined>;

interface BaseUrls {
  anthropic?: string;
  openai?: string;
}

export const processEnv: Env = process.env;

const read = (env: Env, name: string) => (env[name] === "" ? undefined : env[name]);

/** What the environment says about the hosted project, ahead of any saved login. */
export const hostedEnv = (env: Env) => ({
  apiUrl: (read(env, "LOREMLLM_API_URL") ?? "https://www.loremllm.com").replace(/\/+$/u, ""),
  configHome: read(env, "XDG_CONFIG_HOME"),
  key: read(env, "LOREMLLM_KEY"),
});

const withVersion = (url: string) =>
  /\/v\d+\/?$/u.test(url) ? url : `${url.replace(/\/+$/u, "")}/v1`;

/** Where the person's own settings send each provider's SDK, if they do. */
export const upstreamsOf = (env: Env) => {
  const upstreams: BaseUrls = {};
  const openai = read(env, "OPENAI_BASE_URL");
  const anthropic = read(env, "ANTHROPIC_BASE_URL");

  if (openai !== undefined) {
    upstreams.openai = openai;
  }

  if (anthropic !== undefined) {
    upstreams.anthropic = withVersion(anthropic);
  }

  return upstreams;
};

/** The environment of a recorded command: its SDKs reach the proxy, and start without a key. */
export const recordedEnv = (env: Env, { anthropic, openai }: BaseUrls) => {
  const recorded = { ...env };

  if (openai !== undefined) {
    recorded.OPENAI_API_KEY = read(env, "OPENAI_API_KEY") ?? "loremllm";
    recorded.OPENAI_BASE_URL = openai;
  }

  if (anthropic !== undefined) {
    recorded.ANTHROPIC_API_KEY = read(env, "ANTHROPIC_API_KEY") ?? "loremllm";
    recorded.ANTHROPIC_BASE_URL = anthropic;
  }

  return recorded;
};
