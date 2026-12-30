# @loremllm/mcp

A fake MCP server for tests and local development. Script what each tool returns, then point your real MCP client at it.

```bash
npm install -D @loremllm/mcp
```

```ts
import { createMockMcpServer, json, toolError } from "@loremllm/mcp";
import { z } from "zod";

const server = createMockMcpServer({
  name: "orders",
  tools: {
    lookupOrder: {
      description: "Find an order by id",
      inputSchema: z.object({ id: z.string() }),
      scenarios: [
        { when: { input: { id: "A-1042" } }, reply: json({ status: "delivered", total: 48 }) },
        { reply: toolError("Order not found") },
      ],
    },
  },
});

server.connect(); // stdio
```

- **stdio, HTTP or in memory**, for clients of the current protocol and of the older ones.
- **Weighted results and sequences**: fail once, then answer. The same call always draws the same result.
- **Failures** on demand: tool errors, protocol errors, dropped connections, timeouts.
- **`server.calls`** lists what your agent asked for.

Docs: [loremllm.com/docs/packages/mcp](https://www.loremllm.com/docs/packages/mcp)

## License

MIT
