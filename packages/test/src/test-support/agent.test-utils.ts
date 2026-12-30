import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { z } from "zod";

const order = z.object({ id: z.string() });

/** A small agent with real tools: the code a person would test with this package. */
export const createAgent = (baseURL: string) => {
  const openai = new OpenAI({ apiKey: "test", baseURL, maxRetries: 0 });
  const refunds: { amount: number; id: string }[] = [];

  const runTool = (name: string, input: string) => {
    const parsed: unknown = JSON.parse(input);

    if (name === "refund") {
      refunds.push(z.object({ amount: z.number(), id: z.string() }).parse(parsed));

      return { ok: true };
    }

    return { status: "delivered", total: 48, ...order.parse(parsed) };
  };

  const step: (messages: ChatCompletionMessageParam[]) => Promise<string> = async (messages) => {
    const completion = await openai.chat.completions.create({
      messages,
      model: "gpt-4.1",
      tools: ["lookupOrder", "refund"].map((name) => ({ function: { name }, type: "function" })),
    });

    const message = completion.choices[0]?.message;
    const calls = message?.tool_calls?.filter((call) => call.type === "function") ?? [];

    if (message === undefined || calls.length === 0) {
      return message?.content ?? "";
    }

    return await step([
      ...messages,
      message,
      ...calls.map((call) => ({
        content: JSON.stringify(runTool(call.function.name, call.function.arguments)),
        role: "tool" as const,
        tool_call_id: call.id,
      })),
    ]);
  };

  return {
    refunds,
    run: async (prompt: string) => await step([{ content: prompt, role: "user" }]),
  };
};
