# @loremllm/transport

## 0.7.2 — 2026-12-20

- dependency updates
- published from CI with provenance

## 0.7.1 — 2026-10-10

- fix(transport): realign static eve handler with eve 0.42 protocol
- drop dead .d.ts builds; inline transport tsconfig
- tests: vitest → node:test; lint: ultracite oxlint presets
- dep updates

## 0.7.0 — 2026-07-09

### Minor Changes

- new `@loremllm/transport/eve` entry: static mock server for the eve agent framework (stream protocol v18) — implements eve's session + NDJSON stream routes from the same `mockResponse` generator API as `StaticChatTransport`
- `EveSessionStore` seam + `parseEveSessionRecord` for DB-backed sessions on serverless
- peer dep widened to `ai@^6.0.0 || ^7.0.0`
- README: v7-era `useChat` examples (`@ai-sdk/react`, `sendMessage`), fix clipboard subpath import

## 0.6.1

### Patch Changes

- add a clear method

## 0.6.0

### Minor Changes

- update to support ai-sdk v6

## 0.5.1

### Patch Changes

- update readme

## 0.5.0

### Minor Changes

- error handling and copy function

## 0.4.6

### Patch Changes

- add copy to clipboard helper

## 0.4.5

### Patch Changes

- more tool part typing fixes

## 0.4.4

### Patch Changes

- update tool typing

## 0.4.3

### Patch Changes

- 96c40a8: fix tool calling delay

## 0.4.2

### Patch Changes

- remove factory method, update readme

## 0.4.1

### Patch Changes

- fix tool call ordering

## 0.4.0

### Minor Changes

- add in auto text chunking

## 0.3.0

### Minor Changes

- d78973e: Update call signature to be generator

## 0.2.0

### Minor Changes

- 04ebc2a: add in tool call responses

## 0.1.2

### Patch Changes

- add keywords

## 0.1.1

### Patch Changes

- 24a035a: initial publish
