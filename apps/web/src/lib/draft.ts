import type { Dispatch } from "react";
import { useReducer } from "react";

/** A form's editable text, one string per field. */
type Draft<T> = Record<keyof T, string>;

export interface DraftEdit<T extends Draft<T>> {
  type: "edit";
  field: keyof T;
  value: string;
}

type DraftEvent<T extends Draft<T>> = DraftEdit<T> | { type: "reset"; draft: T };

type DraftTransition = <T extends Draft<T>>(draft: T, event: DraftEvent<T>) => T;

export const draftReducer: DraftTransition = (draft, event) => {
  switch (event.type) {
    case "edit": {
      return { ...draft, [event.field]: event.value };
    }

    case "reset": {
      return event.draft;
    }

    default: {
      return draft;
    }
  }
};

/** `value` and `onChange` for one field's input, wired to a draft's reducer. */
export const bindDraftField =
  <T extends Draft<T>>(draft: T, dispatch: Dispatch<DraftEdit<T>>) =>
  (field: keyof T) => ({
    onChange: (event: { target: { value: string } }) => {
      dispatch({ field, type: "edit", value: event.target.value });
    },
    value: draft[field],
  });

/**
 * A form's draft as a reducer. Spread `field(name)` onto an input; `reset()`
 * returns to the initial draft, `reset(next)` to another one.
 */
export const useDraft = <T extends Draft<T>>(initial: T) => {
  const [draft, dispatch] = useReducer(draftReducer<T>, initial);

  return {
    draft,
    field: bindDraftField(draft, dispatch),
    reset: (next: T = initial) => {
      dispatch({ draft: next, type: "reset" });
    },
  };
};
