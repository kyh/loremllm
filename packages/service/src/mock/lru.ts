/** A map that forgets what was used longest ago once it holds more than `max`. */
export const createLru = <VALUE>(max: number) => {
  const entries = new Map<string, VALUE>();

  return {
    get: (key: string) => {
      const value = entries.get(key);

      if (value !== undefined) {
        entries.delete(key);
        entries.set(key, value);
      }

      return value;
    },
    set: (key: string, value: VALUE) => {
      entries.delete(key);
      entries.set(key, value);

      for (const oldest of entries.keys()) {
        if (entries.size <= max) {
          break;
        }

        entries.delete(oldest);
      }
    },
  };
};
