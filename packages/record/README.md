# @loremllm/record

Record real LLM and MCP traffic once, then replay it in tests without a key or a network.

```bash
npm install -D @loremllm/record
```

```ts
import OpenAI from "openai";
import { recordFetch } from "@loremllm/record";

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY ?? "replay",
  fetch: recordFetch({
    mock: "support-bot",
    mode: process.env.CI ? "replay" : "auto",
  }),
});
```

- **`auto`** replays what is recorded and records what isn't. **`replay`** never calls the provider. **`record`** starts over.
- **One JSON file for each conversation**, in `loremllm/recordings/<mock>`, streams and their timing included.
- **No keys saved.** Request headers are dropped, and `redact` takes out what else you name.
- **MCP servers too**, with `recordMcp({ mock, command, args })`.

To record a whole command without touching its code, use `npx loremllm record` from [`loremllm`](https://www.npmjs.com/package/loremllm).

Docs: [loremllm.com/docs/mocks/recording](https://www.loremllm.com/docs/mocks/recording)

## License

MIT
