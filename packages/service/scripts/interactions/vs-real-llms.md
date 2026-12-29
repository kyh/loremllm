# LoremLLM vs Real LLM APIs

LoremLLM and real LLMs serve different purposes! Here's when to use each:

## 🎯 Use LoremLLM When:

- **Development/Prototyping:** Building UI before backend is ready
- **Testing:** Need predictable, consistent responses for tests
- **Demos:** Want to control exactly what's shown
- **Learning:** Teaching concepts without API costs
- **Offline:** Need to work without internet access, with the npm packages
- **Cost Sensitive:** Want to minimize API costs during development

## 🤖 Use Real LLMs (OpenAI, Claude, etc.) When:

- **Production:** Serving real users with dynamic queries
- **Creativity:** Need novel, generated responses
- **Flexibility:** Can't predict all possible user inputs
- **Complex Reasoning:** Need true understanding and reasoning
- **Dynamic Content:** Responses depend on real-time data

## 🎨 Best Practice: Use Both!

```typescript
import { StaticChatTransport } from "@loremllm/ai-sdk";
import { DefaultChatTransport } from "ai";

const transport = isDevelopment
  ? new StaticChatTransport({ mockResponse }) // Fast, free, predictable
  : new DefaultChatTransport({ api: "/api/chat" }); // Your real model
```

**Pro tip:** Start with LoremLLM for development, then gradually introduce real LLMs as you validate your use case!
