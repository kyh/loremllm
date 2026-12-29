# @loremllm/eve

## 0.8.3 — 2026-12-29

- internal: tool names come from the helper in `@loremllm/ai-sdk`, which it now needs at 0.8.3; no API change

## 0.8.2 — 2026-12-24

- fix: two messages answered at once both keep their turn; the second used to overwrite the first
- `EveSessionStore.set` may resolve `false` to refuse a turn that no longer follows the stored one; a store that resolves nothing works as before

## 0.8.1 — 2026-12-20

- internal: explicit reducers and a simpler turn builder; no API change
- dependency updates

## 0.8.0 — 2026-11-26

- first release, split out of `@loremllm/transport`@0.7.1; API unchanged
