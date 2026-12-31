import { pageLinks } from "#/lib/agent/markdown.ts";
import { siteConfig } from "#/lib/site-config.ts";

export type CoverMotif = "stack" | "wave" | "branch" | "loop" | "grid" | "split";

interface Fact {
  label: string;
  value: string;
}

export interface Feature {
  id: string;
  title: string;
  description: string;
  motif: CoverMotif;
  facts: Fact[];
}

export interface Capability {
  title: string;
  description: string;
}

export const coreFeatures: Feature[] = [
  {
    description:
      "Save a question and its answer. Anything that means the same gets that answer, however it's worded.",
    facts: [
      { label: "Matching", value: "By meaning" },
      { label: "Threshold", value: "Optional" },
      { label: "Below it", value: "404" },
    ],
    id: "matching",
    motif: "branch",
    title: "Semantic matching",
  },
  {
    description:
      "Every public collection answers on an AI SDK endpoint and an eve endpoint. Point useChat or useEveAgent at it.",
    facts: [
      { label: "Formats", value: "AI SDK, eve" },
      { label: "Keys", value: "None" },
      { label: "CORS", value: "Any origin" },
    ],
    id: "endpoints",
    motif: "split",
    title: "Two endpoints",
  },
  {
    description:
      "Replies arrive word by word, the way a model sends them. In the packages, you set the pace.",
    facts: [
      { label: "Hosted", value: "20 ms a word" },
      { label: "Packages", value: "Fixed, range or function" },
      { label: "Split by", value: "Word, pattern or not at all" },
    ],
    id: "streaming",
    motif: "wave",
    title: "Realistic streaming",
  },
  {
    description:
      "Write a tool call into a reply, with its input and result. Your tool UI renders it, and nothing runs.",
    facts: [
      { label: "States", value: "Waiting, done, failed" },
      { label: "In collections", value: "A Markdown block" },
      { label: "In packages", value: "A message part" },
    ],
    id: "tools",
    motif: "loop",
    title: "Tool calls",
  },
];

export const capabilities: Capability[] = [
  {
    description: "The packages run in your own code: browser, server or test. No network, no key.",
    title: "Works offline",
  },
  {
    description:
      "Your reply function gets the whole conversation, so it can answer by question or by turn.",
    title: "Multi-turn replies",
  },
  {
    description: "Throw an error or fail a tool call, and see what your UI does with it.",
    title: "Failures on demand",
  },
  {
    description: "Stream reasoning, files, sources and your own data parts into useChat.",
    title: "Every message part",
  },
  {
    description: "Turn a live chat into a scripted reply you can paste into your code.",
    title: "Copy a real reply",
  },
  {
    description: "Stream filler text or your own Markdown from one URL. No account needed.",
    title: "Lorem and Markdown",
  },
];

export interface Step {
  title: string;
  description: string;
}

export const steps: Step[] = [
  {
    description: "Save the questions you expect and the answers you want in the dashboard.",
    title: "Create a collection",
  },
  {
    description: "Make it public, then point useChat or an eve client at its endpoint.",
    title: "Connect your UI",
  },
  {
    description: "Build before the backend exists. Give demos that never go off script.",
    title: "Ship",
  },
];

export interface Package {
  name: string;
  description: string;
  href: string;
}

export const packages: Package[] = [
  {
    description:
      "A fake model you define in code. Point the OpenAI, Anthropic or AI SDK at it and test your agent for real.",
    name: "loremllm",
    href: "/docs/mocks",
  },
  {
    description:
      "Script the model inside a test, assert on what your agent did, and get pass rates over hundreds of runs with no model spend.",
    name: "@loremllm/test",
    href: "/docs/packages/test",
  },
  {
    description:
      "Chat transport for the Vercel AI SDK. Stream scripted replies into useChat with no network.",
    name: "@loremllm/ai-sdk",
    href: "/docs/packages/ai-sdk",
  },
  {
    description: "Serve scripted turns over the eve agent protocol from any server.",
    name: "@loremllm/eve",
    href: "/docs/packages/eve",
  },
];

export interface StreamEvent {
  at: number;
  kind: string;
  body: string;
}

export const heroStream: StreamEvent[] = [
  { at: 0, body: 'POST /api/chat  "Where is order A-1042?"', kind: "request" },
  { at: 300, body: "Let me look that up.", kind: "text" },
  { at: 620, body: 'lookupOrder({ id: "A-1042" })', kind: "tool call" },
  { at: 860, body: '{ status: "shipped", eta: "Friday" }', kind: "tool result" },
  { at: 1100, body: "It shipped, and should reach you on Friday.", kind: "text" },
  { at: 1700, body: '{ title: "Order status", similarity: 0.94 }', kind: "finish" },
  { at: 2300, body: 'POST /api/chat  "I want my money back"', kind: "request" },
  { at: 2600, body: 'refund({ orderId: "A-1042" })', kind: "tool call" },
  { at: 2840, body: "{ amount: 48 }", kind: "tool result" },
  { at: 3080, body: "Done. $48 is on its way back.", kind: "text" },
  { at: 3500, body: '{ title: "Refund", similarity: 0.91 }', kind: "finish" },
];

export interface ScenarioRow {
  trigger: string;
  reply: string;
}

export const scenarioRows: ScenarioRow[] = [
  { reply: "Calls lookupOrder, then answers", trigger: '"Where is my order?"' },
  { reply: "The same answer", trigger: '"has my package shipped yet"' },
  { reply: "Calls refund, then answers", trigger: '"I want my money back"' },
  { reply: "The same answer", trigger: '"can I return this?"' },
  { reply: "404, if you set a match threshold", trigger: '"Tell me a joke"' },
];

export const uiTestCode = `import { StaticChatTransport } from "@loremllm/ai-sdk";

test("shows the refund", async () => {
  const transport = new StaticChatTransport({
    async *mockResponse() {
      yield {
        type: "tool-refund",
        toolName: "refund",
        toolCallId: "call_1",
        state: "output-available",
        input: { orderId: "A-1042" },
        output: { amount: 48 },
      };
      yield { type: "text", text: "Done. $48 is on its way back." };
    },
  });

  render(<SupportChat transport={transport} />);
  await userEvent.type(
    screen.getByRole("textbox"),
    "Refund order A-1042{Enter}",
  );

  await screen.findByText("Done. $48 is on its way back.");
});`;

export interface Question {
  question: string;
  answer: string;
}

export const questions: Question[] = [
  {
    answer:
      "You write the reply, not the wire format. LoremLLM turns it into the stream your client expects, tool calls included. With a collection, people can also word a question their own way and still get the answer you wrote.",
    question: "How is this different from mocking an endpoint?",
  },
  {
    answer:
      "Not to write answers. You only get back what you stored. Collections, and mocks that match by meaning, use an embedding model to compare questions. Nothing else uses a model.",
    question: "Does it call a real model?",
  },
  {
    answer:
      "Mocks answer the OpenAI and Anthropic SDKs, the Vercel AI SDK and eve, hosted or on your own machine. Collections answer useChat, eve and anything that can read a stream over HTTP.",
    question: "Which clients work?",
  },
  {
    answer:
      "Only to make collections or host mocks, and that's free. The packages, public collections, and the lorem and Markdown streams need no account.",
    question: "Do I need an account?",
  },
  {
    answer:
      "Yes. The packages run with no network and no key, and give the same reply every time. Use those in CI rather than the hosted endpoint, which has a rate limit.",
    question: "Can I run it in CI?",
  },
  {
    answer: "Yes. The packages and this site are on GitHub.",
    question: "Is it open source?",
  },
];

export interface FooterSection {
  title: string;
  links: { label: string; href: string }[];
}

export const footerSections: FooterSection[] = [
  {
    links: [
      { href: "/docs", label: "Docs" },
      { href: "/dashboard", label: "Dashboard" },
      { href: "/auth/login", label: "Sign in" },
      { href: "/llms.txt", label: "llms.txt" },
    ],
    title: "Product",
  },
  {
    links: pageLinks
      .filter((page) => page.href !== "/docs")
      .map((page) => ({ href: page.href ?? "/", label: page.label })),
    title: siteConfig.name,
  },
  {
    links: [
      { href: siteConfig.repository, label: "GitHub" },
      { href: siteConfig.npmPackage, label: "npm" },
      { href: "https://x.com/kaiyuhsu", label: "X" },
    ],
    title: "Elsewhere",
  },
];
