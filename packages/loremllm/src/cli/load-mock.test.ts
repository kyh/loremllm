import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { z } from "zod";

import { defineMock, text } from "../index.ts";
import { serializeMock } from "../mock-schema.ts";
import { loadMock } from "./load-mock.ts";

const mockSaying = (slug: string, reply: string) =>
  serializeMock(defineMock(slug, { scenarios: [{ reply: text(reply) }] }));

const createProject = async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "loremllm-"));
  const seen: string[] = [];

  const server = createServer((request, response) => {
    seen.push(`${String(request.headers.authorization)} ${String(request.url)}`);
    const found = request.url === "/api/v1/mocks/hosted";
    response.writeHead(found ? 200 : 404, { "content-type": "application/json" });
    response.end(
      JSON.stringify(
        found
          ? {
              definition: mockSaying("hosted", "From the project."),
              managedBy: "config",
              path: "/m/acme/hosted",
              slug: "hosted",
              version: 3,
            }
          : { detail: "This project has no mock with that slug." },
      ),
    );
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  await mkdir(path.join(cwd, "loremllm/mocks"), { recursive: true });
  await writeFile(
    path.join(cwd, "loremllm/mocks/saved.json"),
    JSON.stringify(mockSaying("saved", "From a file.")),
  );
  const { port } = z.object({ port: z.number() }).parse(server.address());

  return {
    cwd,
    env: { LOREMLLM_API_URL: `http://127.0.0.1:${String(port)}`, LOREMLLM_KEY: "lm_live_test" },
    seen,
    [Symbol.asyncDispose]: async () => {
      server.close();
      await rm(cwd, { force: true, recursive: true });
    },
  };
};

test("a mock the project doesn't have comes from the hosted one, with the key", async () => {
  await using project = await createProject();
  const mock = await loadMock("hosted", project);

  assert.equal(mock.slug, "hosted");
  assert.deepEqual(project.seen, ["Bearer lm_live_test /api/v1/mocks/hosted"]);
  await assert.rejects(loadMock("nobody", project), /no mock with that slug/u);
});

test("a mock in the project wins, and asks nobody", async () => {
  await using project = await createProject();
  const mock = await loadMock("saved", project);

  assert.equal(mock.slug, "saved");
  assert.deepEqual(project.seen, []);
});

test("nothing is fetched without a key", async () => {
  await using project = await createProject();
  const env = { ...project.env, LOREMLLM_KEY: undefined };

  await assert.rejects(loadMock("hosted", { cwd: project.cwd, env }), /This project has saved/u);
  assert.deepEqual(project.seen, []);
});
