# @loremllm/ai-sdk

## 0.8.3 — 2026-12-29

- fix: a `tool-<name>` part without a `toolName` streams as `<name>`, as in `@loremllm/eve`; it used to reach the UI as `tool-tool`

## 0.8.2 — 2026-12-24

- fix: an empty `text` or `reasoning` part ends like any other instead of staying in the `streaming` state

## 0.8.1 — 2026-12-20

- internal: transport state modeled as an explicit reducer; no API change
- dependency updates

## 0.8.0 — 2026-11-26

- first release, split out of `@loremllm/transport`@0.7.1; API unchanged
