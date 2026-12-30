import type { RouterInputs } from "@repo/contract";

type Definition = RouterInputs["mock"]["create"]["definition"];

export type TemplateName = "blank" | "coding" | "extraction" | "rag" | "support";

interface MockTemplate {
  label: string;
  hint: string;
  slug: string;
  definition: Definition;
}

const FALLBACK = {
  name: "fallback",
  reply: { sentences: [2, 4], type: "lorem" },
};

/** What a new mock can start from. */
export const MOCK_TEMPLATES: Record<TemplateName, MockTemplate> = {
  blank: {
    definition: { scenarios: [FALLBACK] },
    hint: "One scenario that answers everything with lorem ipsum",
    label: "Blank",
    slug: "my-mock",
  },
  support: {
    definition: {
      description: "Looks up an order, then answers with what the tool returned",
      scenarios: [
        {
          name: "order-found",
          reply: {
            text: "Order {{toolResults.lookupOrder.id}} is {{toolResults.lookupOrder.status}}.",
            type: "text",
          },
          when: { toolResult: "lookupOrder" },
        },
        {
          name: "look-up-order",
          reply: { input: { orderId: "A-1001" }, toolName: "lookupOrder", type: "tool-call" },
          when: { prompt: { flags: "i", regex: "order|package|delivery" } },
        },
        {
          name: "refund",
          reply: {
            choices: [
              {
                name: "approved",
                reply: { text: "Your refund is on its way. Allow five days.", type: "text" },
                weight: 3,
              },
              {
                name: "needs-a-person",
                reply: { text: "I'm passing this to a colleague.", type: "text" },
                weight: 1,
              },
            ],
            type: "one-of",
          },
          when: { prompt: "refund" },
        },
        { name: "fallback", reply: { text: "How can I help with your order?", type: "text" } },
      ],
    },
    hint: "A tool call, its follow-up and a weighted reply",
    label: "Support agent",
    slug: "support-agent",
  },
  rag: {
    definition: {
      description: "Answers with sources, or says it found nothing",
      scenarios: [
        {
          name: "nothing-found",
          reply: { text: "I couldn't find that in the documents.", type: "text" },
          when: { prompt: "unknown" },
        },
        {
          name: "answer",
          reply: [
            { text: "Checking the documents.", type: "reasoning" },
            { sentences: [2, 3], type: "lorem" },
            { title: "Handbook", type: "source", url: "https://example.com/handbook" },
            { title: "FAQ", type: "source", url: "https://example.com/faq" },
          ],
        },
      ],
    },
    hint: "Reasoning, an answer and the sources behind it",
    label: "Answers with sources",
    slug: "docs-answerer",
  },
  coding: {
    definition: {
      description: "Reads a file, then proposes a change to it",
      scenarios: [
        {
          name: "propose-change",
          reply: {
            text: "The total ignores quantity:\n\n```ts\nconst total = items.reduce((sum, item) => sum + item.price * item.quantity, 0);\n```",
            type: "markdown",
          },
          when: { toolResult: "readFile" },
        },
        {
          name: "read-file",
          reply: [
            { text: "I'll look at the cart first.", type: "text" },
            { input: { path: "src/cart.ts" }, toolName: "readFile", type: "tool-call" },
          ],
        },
      ],
    },
    hint: "Reads a file, then answers in Markdown with code",
    label: "Coding agent",
    slug: "coding-agent",
  },
  extraction: {
    definition: {
      description: "Structured output, once cut short to test the parser",
      scenarios: [
        {
          name: "cut-short",
          reply: [
            { type: "json", value: { customer: "Ada", items: [] } },
            { reason: "length", type: "finish" },
          ],
          when: { prompt: "too long" },
        },
        {
          name: "invoice",
          reply: {
            type: "json",
            value: { customer: "Ada", items: [{ name: "Keyboard", quantity: 1 }], total: 89 },
          },
        },
      ],
    },
    hint: "A JSON object, and one that stops too early",
    label: "Structured extraction",
    slug: "invoice-extractor",
  },
};

export const isTemplateName = (name: string): name is TemplateName =>
  Object.hasOwn(MOCK_TEMPLATES, name);
