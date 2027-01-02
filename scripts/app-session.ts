import { execFileSync } from "node:child_process";
import path from "node:path";

/** The account `pnpm db:seed` creates, with a personal organization and the Demo collection. */
export const SEEDED_EMAIL = "dev@loremllm.local";

const deadline = () => AbortSignal.timeout(15_000);

/** What a failed response said, for an error that names the step that broke. */
export const describeResponse = async (response: Response) => {
  const body = await response.text().catch(() => "<unreadable body>");
  const trimmed = body.replaceAll(/\s+/gu, " ").trim();

  return `HTTP ${response.status} — ${trimmed.slice(0, 400) || "<empty body>"}`;
};

/** A fresh sign-in code for `email`, minted straight into the database. */
export const mintSignInCode = (email: string) =>
  execFileSync(process.execPath, [path.join(import.meta.dirname, "sign-in-code.ts"), email], {
    encoding: "utf-8",
  }).trim();

/** Signs the seeded user in through the real email-code endpoint and returns the cookie header. */
export const signIn = async (baseUrl: string) => {
  const response = await fetch(`${baseUrl}/api/auth/sign-in/email-otp`, {
    body: JSON.stringify({ email: SEEDED_EMAIL, otp: mintSignInCode(SEEDED_EMAIL) }),
    headers: { "content-type": "application/json", origin: baseUrl },
    method: "POST",
    signal: deadline(),
  });

  if (!response.ok) {
    throw new Error(
      `sign-in as ${SEEDED_EMAIL} failed: ${await describeResponse(response)}. ` +
        "Is the database seeded? (pnpm db:seed)",
    );
  }

  const cookies = response.headers.getSetCookie();

  if (cookies.length === 0) {
    throw new Error("sign-in succeeded but set no session cookie");
  }

  return cookies.map((value) => value.split(";")[0]).join("; ");
};
