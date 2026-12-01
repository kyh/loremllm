import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { getIP } from "better-auth/api";

import { parseEnv } from "../env.ts";
import { clientIpOf, clientIpOptionsOf } from "./client-ip.ts";

const FORWARDED = { "x-forwarded-for": "203.0.113.9", "x-vercel-forwarded-for": "198.51.100.7" };

const betterAuthIpOf = (source: NodeJS.ProcessEnv, headers: Record<string, string>) =>
  getIP(new Headers(headers), { advanced: { ipAddress: clientIpOptionsOf(parseEnv(source)) } });

describe("clientIpOptionsOf", () => {
  test("trusts Vercel's own header on Vercel, and no header elsewhere", () => {
    assert.deepEqual(clientIpOptionsOf(parseEnv({ VERCEL: "1" })), {
      ipAddressHeaders: ["x-vercel-forwarded-for"],
    });
    assert.deepEqual(clientIpOptionsOf(parseEnv({})), { ipAddressHeaders: [] });
    assert.deepEqual(clientIpOptionsOf(parseEnv({ VERCEL: "" })), { ipAddressHeaders: [] });
  });

  test("on Vercel the rate limiter reads the address Vercel set, not one a proxy forwarded", () => {
    assert.equal(betterAuthIpOf({ VERCEL: "1" }, FORWARDED), "198.51.100.7");
    assert.notEqual(
      betterAuthIpOf({ VERCEL: "1" }, { "x-forwarded-for": "203.0.113.9" }),
      "203.0.113.9",
    );
  });

  test("off Vercel a forwarded address a client can send is never the rate limiter's key", () => {
    for (const forwarded of Object.values(FORWARDED)) {
      assert.notEqual(betterAuthIpOf({}, FORWARDED), forwarded);
    }
  });
});

describe("clientIpOf", () => {
  const headers = new Headers({ ...FORWARDED, "x-real-ip": "192.0.2.4" });

  test("on Vercel reads the address @vercel/functions reports", () => {
    assert.equal(clientIpOf(headers, parseEnv({ VERCEL: "1" })), "192.0.2.4");
  });

  test("on Vercel counts an IPv6 client per /64, as better-auth does", () => {
    const vercel = parseEnv({ VERCEL: "1" });

    assert.equal(
      clientIpOf(new Headers({ "x-real-ip": "2001:db8:0:0:1::1" }), vercel),
      clientIpOf(new Headers({ "x-real-ip": "2001:db8::ffff:2" }), vercel),
    );
  });

  test("off Vercel trusts no header a client can send", () => {
    assert.equal(clientIpOf(headers, parseEnv({})), undefined);
  });
});
