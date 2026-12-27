# Integrating LoremLLM

Every public collection has an endpoint. No API key needed.

## 📦 With the Vercel AI SDK

```tsx
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";

const { messages, sendMessage } = useChat({
  transport: new DefaultChatTransport({
    api: "https://www.loremllm.com/api/chat",
    body: { type: "chat", collectionId: "<collectionId>" },
  }),
});
```

## 🤖 With eve

```tsx
import { useEveAgent } from "eve/react";

const agent = useEveAgent({
  host: "https://www.loremllm.com/api/eve/<collectionId>",
});
```

## 🔌 With curl

```bash
curl -N -X POST https://www.loremllm.com/api/chat \
  -H "content-type: application/json" \
  -d '{"type":"chat","collectionId":"<collectionId>","messages":[{"role":"user","parts":[{"type":"text","text":"What is LoremLLM?"}]}]}'
```

## 📴 With no network

Install `@loremllm/ai-sdk` or `@loremllm/eve` and write the replies in your own code.

Read more in the [docs](https://www.loremllm.com/docs).
