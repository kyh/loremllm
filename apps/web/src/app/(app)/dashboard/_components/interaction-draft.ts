import type { DraftEdit } from "#/lib/draft.ts";
import { draftReducer } from "#/lib/draft.ts";

interface InteractionDraft {
  title: string;
  description: string;
  input: string;
  output: string;
}

export const emptyInteractionDraft: InteractionDraft = {
  description: "",
  input: "",
  output: "",
  title: "",
};

export const draftFromInteraction = (interaction: {
  title: string;
  description: string | null;
  input: string;
  output: string;
}) =>
  ({
    description: interaction.description ?? "",
    input: interaction.input,
    output: interaction.output,
    title: interaction.title,
  }) satisfies InteractionDraft;

/** Trims a draft into the fields the interaction procedures take, or the reason it can't be saved. */
export const parseInteractionDraft = (draft: InteractionDraft) => {
  const value = {
    description: draft.description.trim(),
    input: draft.input.trim(),
    output: draft.output.trim(),
    title: draft.title.trim(),
  };

  if (!value.title.length || !value.input.length || !value.output.length) {
    return { error: "Title, input, and output are required", ok: false } as const;
  }

  return { ok: true, value } as const;
};

/**
 * The edit dialog. Opening seeds the draft from the interaction as it is at
 * that moment, so a refetch while editing never overwrites typing; closing
 * keeps the draft, so the closing animation doesn't flash the old values.
 */
interface EditDialogState {
  open: boolean;
  draft: InteractionDraft;
}

type EditDialogEvent =
  | { type: "open"; draft: InteractionDraft }
  | { type: "close" }
  | DraftEdit<InteractionDraft>;

type EditDialogTransition = (state: EditDialogState, event: EditDialogEvent) => EditDialogState;

export const editDialogReducer: EditDialogTransition = (state, event) => {
  switch (event.type) {
    case "open": {
      return { draft: event.draft, open: true };
    }

    case "close": {
      return state.open ? { ...state, open: false } : state;
    }

    case "edit": {
      return state.open ? { draft: draftReducer(state.draft, event), open: true } : state;
    }

    default: {
      return state;
    }
  }
};
