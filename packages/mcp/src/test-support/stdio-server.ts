import { createMockMcpServer, fault, json, sequence, text } from "../index.ts";

createMockMcpServer({
  name: "Orders",
  tools: {
    lookupOrder: { scenarios: [{ reply: json({ total: 48 }) }] },
    poll: { scenarios: [{ reply: sequence(text("pending"), fault("abort")) }] },
  },
}).connect();
