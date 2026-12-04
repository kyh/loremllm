export const emptyCollectionDraft = { description: "", name: "" };

export const settingsDraftFromCollection = (collection: {
  name: string | null;
  description: string | null;
  minSimilarity: number;
}) => ({
  description: collection.description ?? "",
  minSimilarityPercent: String(Math.round(collection.minSimilarity * 100)),
  name: collection.name ?? "",
});

const parseName = (name: string) => {
  const trimmed = name.trim();

  return trimmed.length ? trimmed : null;
};

/** A new collection's fields, trimmed, or the reason it can't be created. */
export const parseNewCollection = (draft: typeof emptyCollectionDraft) => {
  const name = parseName(draft.name);

  if (name === null) {
    return { error: "Collection name is required", ok: false } as const;
  }

  return {
    ok: true,
    value: { description: draft.description.trim() || undefined, name },
  } as const;
};

/** A collection's edited settings, trimmed and the threshold as a fraction, or the reason they can't be saved. */
export const parseCollectionSettings = (draft: ReturnType<typeof settingsDraftFromCollection>) => {
  const name = parseName(draft.name);

  if (name === null) {
    return { error: "Collection name is required", ok: false } as const;
  }

  const percent = Number(draft.minSimilarityPercent);

  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    return { error: "Match threshold must be between 0 and 100", ok: false } as const;
  }

  return {
    ok: true,
    value: { description: draft.description.trim(), minSimilarity: percent / 100, name },
  } as const;
};
