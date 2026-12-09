import { z } from "zod";

const optionalText = z
  .string()
  .optional()
  .transform((value) => {
    const trimmed = value?.trim();

    return trimmed === "" ? undefined : trimmed;
  });

const textOr = (fallback: string) => optionalText.transform((value) => value ?? fallback);

const origin = optionalText.pipe(
  z
    .url({ protocol: /^https?$/u })
    .transform((url) => new URL(url).origin)
    .optional(),
);

const port = optionalText.pipe(
  z
    .string()
    .regex(/^\d{1,5}$/u, "PORT must be a port number")
    .optional(),
);

const configSchema = z.object({
  AI_GATEWAY_API_KEY: optionalText,

  BETTER_AUTH_SECRET: optionalText,
  BETTER_AUTH_URL: origin,

  EMAIL_FROM: textOr("LoremLLM <noreply@notifications.loremllm.com>"),

  GITHUB_CLIENT_ID: textOr(""),
  GITHUB_CLIENT_SECRET: textOr(""),

  NEXT_PUBLIC_GITHUB_EMULATOR_URL: origin,

  PORT: port,

  RESEND_API_KEY: optionalText,
});

const platformSchema = z.object({
  NODE_ENV: optionalText,
  VERCEL: optionalText,
  VERCEL_ENV: optionalText,
  VERCEL_PROJECT_PRODUCTION_URL: optionalText,
  VERCEL_URL: optionalText,
});

const envSchema = z.object({ ...configSchema.shape, ...platformSchema.shape });

export const ENV_KEYS = configSchema.keyof().options;

export const PLATFORM_ENV_KEYS = platformSchema.keyof().options;

export const parseEnv = (source: NodeJS.ProcessEnv) => envSchema.parse(source);

export const env = parseEnv(process.env);
