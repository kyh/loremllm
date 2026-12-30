import { z } from "zod";

import type { JsonObject } from "./fields.ts";
import { DraftError, jsonObject, parseJson } from "./fields.ts";
import type { ScenarioDraft } from "./scenario-draft.ts";
import { readScenario, writeScenario } from "./scenario-draft.ts";

export interface EditorState {
  /** The version the draft started from. */
  version: number;
  scenarios: ScenarioDraft[];
  /** Everything the mock sets besides its scenarios, as JSON. */
  options: string;
  openId: string | null;
  edited: boolean;
}

export type EditorEvent =
  | { type: "load"; definition: JsonObject; version: number }
  | { type: "options"; options: string }
  | { type: "open"; id: string | null }
  | { type: "add"; scenario: ScenarioDraft; first?: boolean }
  | { type: "change"; scenario: ScenarioDraft }
  | { type: "move"; id: string; to: number }
  | { type: "remove"; id: string };

export const openEditor = (definition: JsonObject, version: number) => {
  const { scenarios, slug: _slug, visibility: _visibility, ...options } = definition;

  return {
    edited: false,
    openId: null,
    options: JSON.stringify(options, null, 2),
    scenarios: z
      .array(jsonObject)
      .catch([])
      .parse(scenarios)
      .map((scenario) => readScenario(scenario)),
    version,
  } satisfies EditorState;
};

const moved = (scenarios: ScenarioDraft[], id: string, to: number) => {
  const scenario = scenarios.find((item) => item.id === id);

  return scenario === undefined
    ? scenarios
    : scenarios.filter((item) => item !== scenario).toSpliced(to, 0, scenario);
};

type EditorTransition = (state: EditorState, event: EditorEvent) => EditorState;

export const editorReducer: EditorTransition = (state, event) => {
  switch (event.type) {
    case "load": {
      return openEditor(event.definition, event.version);
    }

    case "options": {
      return { ...state, edited: true, options: event.options };
    }

    case "open": {
      return { ...state, openId: event.id };
    }

    case "add": {
      return {
        ...state,
        edited: true,
        openId: event.scenario.id,
        scenarios:
          event.first === true
            ? [event.scenario, ...state.scenarios]
            : [...state.scenarios, event.scenario],
      };
    }

    case "change": {
      return {
        ...state,
        edited: true,
        scenarios: state.scenarios.map((item) =>
          item.id === event.scenario.id ? event.scenario : item,
        ),
      };
    }

    case "move": {
      return { ...state, edited: true, scenarios: moved(state.scenarios, event.id, event.to) };
    }

    case "remove": {
      return {
        ...state,
        edited: true,
        openId: state.openId === event.id ? null : state.openId,
        scenarios: state.scenarios.filter(({ id }) => id !== event.id),
      };
    }

    default: {
      return state;
    }
  }
};

const writeNumbered = (draft: ScenarioDraft, index: number) => {
  try {
    return writeScenario(draft);
  } catch (error) {
    throw error instanceof DraftError
      ? new DraftError(`Scenario ${index + 1}: ${error.message}.`)
      : error;
  }
};

/** The draft as a definition to test or publish, or what has to be fixed first. */
export const writeDefinition = (slug: string, { options, scenarios }: EditorState) => {
  try {
    const parsed = jsonObject.safeParse(parseJson(options.trim() || "{}", "Mock options"));

    if (!parsed.success) {
      throw new DraftError("Mock options must be a JSON object");
    }

    const definition: JsonObject = {
      ...parsed.data,
      scenarios: scenarios.map(writeNumbered),
      slug,
    };

    return { definition, ok: true } as const;
  } catch (error) {
    if (error instanceof DraftError) {
      return { error: error.message, ok: false } as const;
    }

    throw error;
  }
};
