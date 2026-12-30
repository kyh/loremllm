import { z } from "zod";

import type { Json, JsonObject, Values } from "./fields.ts";
import { DraftError, jsonObject, jsonValue, parseJson } from "./fields.ts";
import type { ConditionName, PartName } from "./scenario-kinds.ts";
import {
  CONDITION_KINDS,
  isConditionName,
  isPartName,
  PART_KINDS,
  readPart,
  writePart,
} from "./scenario-kinds.ts";

export interface ConditionDraft {
  kind: ConditionName;
  values: Values;
}

export interface PartDraft {
  id: string;
  kind: PartName;
  values: Values;
}

/** One way a scenario can answer. `name` and `weight` only count when one is drawn. */
export interface ResultDraft {
  id: string;
  name: string;
  weight: string;
  parts: PartDraft[];
}

export type ReplyMode = "one" | "one-of" | "sequence";

export interface ScenarioForm {
  name: string;
  conditions: ConditionDraft[];
  mode: ReplyMode;
  loop: boolean;
  results: ResultDraft[];
  /** What the form has no inputs for. It's kept as it is. */
  extra: JsonObject;
}

/** A scenario as a form, or as JSON when it says something the form can't show. */
export type ScenarioDraft =
  | { id: string; view: "form"; form: ScenarioForm }
  | { id: string; view: "json"; json: string };

const ids = { last: 0 };

/** A React key. It never reaches the page or the definition. */
export const nextId = () => {
  ids.last += 1;

  return `draft-${ids.last}`;
};

export const newPart = (kind: PartName) =>
  ({ id: nextId(), kind, values: { ...PART_KINDS[kind].initial } }) satisfies PartDraft;

export const newResult = () =>
  ({ id: nextId(), name: "", parts: [newPart("text")], weight: "" }) satisfies ResultDraft;

/** A scenario with one condition, and a text reply still to write. */
export const newScenario = (kind: ConditionName, values: Values) =>
  ({
    form: {
      conditions: [{ kind, values: { ...CONDITION_KINDS[kind].initial, ...values } }],
      extra: {},
      loop: false,
      mode: "one",
      name: "",
      results: [newResult()],
    },
    id: nextId(),
    view: "form",
  }) satisfies ScenarioDraft;

const writeWhen = (conditions: ConditionDraft[]) =>
  Object.fromEntries(
    conditions.map(({ kind, values }) => [kind, CONDITION_KINDS[kind].write(values)]),
  );

const writeParts: (parts: PartDraft[]) => Json = (parts) => {
  const written = parts.map(({ kind, values }) => writePart(kind, values));
  const [only] = written;

  if (only === undefined) {
    throw new DraftError("A reply needs at least one part");
  }

  return written.length === 1 ? only : written;
};

const writeChoice = ({ name, parts, weight }: ResultDraft) => {
  const choice: JsonObject = { reply: writeParts(parts) };

  if (name !== "") {
    choice.name = name;
  }

  if (weight !== "") {
    const share = Number(weight);

    if (!Number.isFinite(share) || share < 0) {
      throw new DraftError("A weight must be 0 or more");
    }

    choice.weight = share;
  }

  return choice;
};

const writeReply: (form: ScenarioForm) => Json = ({ loop, mode, results }) => {
  switch (mode) {
    case "one": {
      return writeParts(results[0]?.parts ?? []);
    }

    case "one-of": {
      return { choices: results.map(writeChoice), type: "one-of" };
    }

    case "sequence": {
      const replies = results.map(({ parts }) => writeParts(parts));

      return loop ? { loop, replies, type: "sequence" } : { replies, type: "sequence" };
    }

    default: {
      return mode satisfies never;
    }
  }
};

const writeForm = (form: ScenarioForm) => {
  const scenario: JsonObject = { ...form.extra };

  if (form.name !== "") {
    scenario.name = form.name;
  }

  if (form.conditions.length > 0) {
    scenario.when = writeWhen(form.conditions);
  }

  scenario.reply = writeReply(form);

  return scenario;
};

/** The scenario as JSON. Throws a `DraftError` that says what to fix. */
export const writeScenario = (draft: ScenarioDraft) => {
  if (draft.view === "form") {
    return writeForm(draft.form);
  }

  const parsed = jsonObject.safeParse(parseJson(draft.json, "The scenario"));

  if (!parsed.success) {
    throw new DraftError("A scenario is a JSON object");
  }

  return parsed.data;
};

const readParts = (reply: Json | undefined) =>
  z
    .array(jsonObject)
    .parse(Array.isArray(reply) ? reply : [reply])
    .map((part) => {
      const kind = z.string().refine(isPartName).parse(part.type);

      return { id: nextId(), kind, values: readPart(kind, part) } satisfies PartDraft;
    });

const choices = z.array(
  z.object({
    name: z.string().default(""),
    reply: jsonValue,
    weight: z.number().optional(),
  }),
);

const readReply = (reply: Json | undefined) => {
  const { type, ...rest } = jsonObject.catch({}).parse(reply);

  if (type === "one-of") {
    return {
      loop: false,
      mode: "one-of" as const,
      results: choices.parse(rest.choices).map((choice) => ({
        id: nextId(),
        name: choice.name,
        parts: readParts(choice.reply),
        weight: choice.weight === undefined ? "" : String(choice.weight),
      })),
    };
  }

  if (type === "sequence") {
    return {
      loop: rest.loop === true,
      mode: "sequence" as const,
      results: z
        .array(jsonValue)
        .parse(rest.replies)
        .map((item) => ({ id: nextId(), name: "", parts: readParts(item), weight: "" })),
    };
  }

  return {
    loop: false,
    mode: "one" as const,
    results: [{ id: nextId(), name: "", parts: readParts(reply), weight: "" }],
  };
};

const readForm = ({ name, reply, when = {}, ...extra }: JsonObject) =>
  ({
    ...readReply(reply),
    conditions: Object.entries(jsonObject.parse(when)).map(([key, value]) => {
      const kind = z.string().refine(isConditionName).parse(key);

      return { kind, values: CONDITION_KINDS[kind].read(value) };
    }),
    extra,
    name: z.string().default("").parse(name),
  }) satisfies ScenarioForm;

const canonical: (value: Json) => string = (value) => {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }

  const { data: object } = jsonObject.safeParse(value);

  if (object !== undefined) {
    return `{${Object.keys(object)
      .toSorted()
      .map((key) => `${JSON.stringify(key)}:${canonical(object[key] ?? null)}`)
      .join(",")}}`;
  }

  return JSON.stringify(value);
};

const formOf = (scenario: JsonObject) => {
  try {
    const form = readForm(scenario);

    return canonical(writeForm(form)) === canonical(scenario) ? form : null;
  } catch {
    return null;
  }
};

export const readScenario = (scenario: JsonObject, id = nextId()) => {
  const form = formOf(scenario);

  const draft: ScenarioDraft =
    form === null
      ? { id, json: JSON.stringify(scenario, null, 2), view: "json" }
      : { form, id, view: "form" };

  return draft;
};

export const asJson = (draft: ScenarioDraft) =>
  ({
    id: draft.id,
    json: JSON.stringify(writeScenario(draft), null, 2),
    view: "json",
  }) satisfies ScenarioDraft;

const scenarioInJson = (json: string) => {
  try {
    return jsonObject.parse(JSON.parse(json));
  } catch {
    return {};
  }
};

/** What a scenario row says while it's closed. */
export const summarize = (draft: ScenarioDraft) => {
  if (draft.view === "json") {
    const scenario = scenarioInJson(draft.json);

    return {
      conditions: Object.keys(jsonObject.catch({}).parse(scenario.when)),
      name: z.string().catch("").parse(scenario.name),
      reply: "Edited as JSON",
    };
  }

  const { conditions, mode, name, results } = draft.form;

  const parts = (results[0]?.parts ?? []).map(({ kind, values }) => {
    const text = values.text ?? values.toolName ?? values.status ?? values.fault ?? "";

    return text === "" ? PART_KINDS[kind].label : `${PART_KINDS[kind].label}: ${text}`;
  });

  const summary = {
    one: parts.join(", then "),
    "one-of": `One of ${results.length} replies, by weight`,
    sequence: `${results.length} replies in turn`,
  } satisfies Record<ReplyMode, string>;

  return {
    conditions: conditions.map(({ kind, values }) => {
      const { label } = CONDITION_KINDS[kind];
      const text = values.text ?? values.name ?? Object.values(values)[0] ?? "";
      const said = values.how === "regex" ? `/${text}/${values.flags ?? ""}` : text;

      return said === "" ? label : `${label}: ${said}`;
    }),
    name,
    reply: summary[mode],
  };
};
