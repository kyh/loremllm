import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { contract } from "./index.ts";
import { callsIn, parityProblems } from "./surface-parity.ts";

const everything = Object.entries(contract).flatMap(([feature, procedures]) =>
  Object.keys(procedures).map((name) => `${feature}.${name}`),
);

const without = (left: string) => everything.filter((name) => name !== left);

const NONE = { extras: {}, gaps: {} };

const REASON = "A reason long enough to read.";

describe("parityProblems", () => {
  test("says nothing of a surface that offers the whole contract", () => {
    assert.deepEqual(parityProblems(NONE, everything), []);
  });

  test("names a procedure the surface lacks, until a gap says why", () => {
    assert.deepEqual(parityProblems(NONE, without("collection.create")), [
      "collection.create is in the contract and not here. Add it, or give the reason in gaps.",
    ]);

    const explained = { extras: {}, gaps: { "collection.create": REASON } };

    assert.deepEqual(parityProblems(explained, without("collection.create")), []);
  });

  test("names what the surface does alone, until an extra says why", () => {
    const offered = [...everything, "collection.archive"];

    assert.deepEqual(parityProblems(NONE, offered), [
      "collection.archive is here and not in the contract. Declare a procedure for it, or give the reason in extras.",
    ]);
    assert.deepEqual(
      parityProblems({ extras: { "collection.archive": REASON }, gaps: {} }, offered),
      [],
    );
  });

  test("names an exception that no longer holds", () => {
    const stale = {
      extras: { "collection.archive": REASON },
      gaps: { "collection.create": REASON },
    };

    assert.deepEqual(parityProblems(stale, everything), [
      "collection.create is here now. Remove it from gaps.",
      "collection.archive is no longer here. Remove it from extras.",
    ]);
  });

  test("names an exception that gives no reason", () => {
    const blank = { extras: {}, gaps: { "collection.create": "todo" } };

    assert.deepEqual(parityProblems(blank, without("collection.create")), [
      "collection.create needs a real reason.",
    ]);
  });
});

test("callsIn finds what source code calls, and not the cache keys it builds", () => {
  const source = `
    useQuery(orpc.collection.list.queryOptions({ input }));
    useMutation(orpc.collection.create.mutationOptions());
    queryClient.invalidateQueries({ queryKey: orpc.collection.delete.key() });
    await caller.organization.get({ slug });
    await authClient.organization.leave({ organizationId });
    await fetch("/api/account/avatar", { method: "DELETE" });
  `;

  assert.deepEqual(callsIn(source).toSorted(), [
    "authClient.organization.leave",
    "collection.create",
    "collection.list",
    "fetch /api/account/avatar",
    "organization.get",
  ]);
});
