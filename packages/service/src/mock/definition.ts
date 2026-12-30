import { ORPCError } from "@orpc/server";
import type { Mock } from "loremllm";
import { parseMock, serializeMock } from "loremllm";
import { z } from "zod";

export type Definition = ReturnType<typeof serializeMock>;

type Json = Parameters<typeof parseMock>[0];

const MAX_SCENARIOS = 100;
const MAX_DEFINITION_CHARS = 256 * 1024;

const MAX_SLUG_LENGTH = 64;
const MAX_SEMANTIC = 100;

const refuse = (message: string) => new ORPCError("BAD_REQUEST", { message });

const jsonObject = z.record(z.string(), z.json());

const scenarioList = z.array(jsonObject);

const toolList = z.object({ tools: z.record(z.string(), z.object({ scenarios: scenarioList })) });

const toolScenariosOf = (mcp: Json | undefined) =>
  Object.values(toolList.safeParse(mcp).data?.tools ?? {}).flatMap((tool) => tool.scenarios);

const regexSource = z.object({ flags: z.string().optional(), regex: z.string() });

const checkRegExp = (value: Json) => {
  const parsed = regexSource.safeParse(value);

  if (!parsed.success) {
    return;
  }

  try {
    // oxlint-disable-next-line no-new -- only whether it compiles matters
    new RegExp(parsed.data.regex, parsed.data.flags);
  } catch {
    throw refuse(`/${parsed.data.regex}/${parsed.data.flags ?? ""} isn't a valid RegExp.`);
  }
};

const inspect: (value: Json) => number = (value) => {
  if (Array.isArray(value)) {
    return value.reduce<number>((total, item) => total + inspect(item), 0);
  }

  const object = jsonObject.safeParse(value);

  if (!object.success) {
    return 0;
  }

  checkRegExp(value);

  return Object.entries(object.data).reduce(
    (total, [key, item]) => total + (key === "semantic" ? 1 : 0) + inspect(item),
    0,
  );
};

const parse = (value: Json) => {
  try {
    return parseMock(value);
  } catch (error) {
    throw refuse(error instanceof Error ? error.message : "This isn't a mock.");
  }
};

/**
 * A mock someone sent, checked against what the hosted service takes. `visibility` comes apart from
 * the rest because it belongs to the mock, not to one version of it.
 */
export const readDefinition = (value: Json) => {
  if (JSON.stringify(value).length > MAX_DEFINITION_CHARS) {
    throw refuse(`A mock can be at most ${MAX_DEFINITION_CHARS / 1024} KB of JSON.`);
  }

  const { visibility, ...mock } = parse(value);

  if (mock.slug.length > MAX_SLUG_LENGTH) {
    throw refuse(`A mock's name can be at most ${MAX_SLUG_LENGTH} characters.`);
  }

  const toolScenarios = Object.values(mock.mcp?.tools ?? {}).flatMap((tool) => tool.scenarios);

  if (mock.scenarios.length + toolScenarios.length > MAX_SCENARIOS) {
    throw refuse(`A mock can have at most ${MAX_SCENARIOS} scenarios, its MCP tools' included.`);
  }

  const definition = serializeMock(mock);
  const { mcp, scenarios = [], stream = null } = definition;
  inspect(stream);

  const conditions = [...scenarioList.parse(scenarios), ...toolScenariosOf(mcp)].map((scenario) => [
    scenario.when ?? null,
    scenario.stream ?? null,
  ]);

  if (inspect(conditions) > MAX_SEMANTIC) {
    throw refuse(`A mock can have at most ${MAX_SEMANTIC} semantic conditions.`);
  }

  return { definition, mock: mock satisfies Mock, visibility };
};
