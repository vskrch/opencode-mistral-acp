# Evaluation & Working Plan: `anomalyco/opencode#65867` (Mistral ACP Integration)

## 1. Root Problem & Upstream Landscape

Mistral is restricting its Vibe subscription keys so they can no longer be used as open API keys against `https://api.mistral.ai/v1`, requiring usage through the official Vibe CLI or `vibe-acp` (Agent Client Protocol).

An external V2 provider plugin (`PVLPM/opencode-vibe-agent`) already implements Mistral Vibe over `vibe-acp`, but unresolved bugs and upstream gaps spanned three repositories:

| Layer | Issue / PR | Impact | Resolution in `opencode-mistral-acp` |
| --- | --- | --- | --- |
| Plugin | `opencode-vibe-agent#1` | Windows `EBUSY` scratch dir cleanup failure & silent refresh failures | Added non-blocking `rmWithRetryAsync` (transient lock codes only) + failure warning preservation (`src/temp.ts`, `src/catalog.ts`) |
| Plugin | `opencode-vibe-agent#5` | Foreign provider history lost on return to Vibe | Integrated `HistorySource` tracking (`foreign` field in session store) + fixed fork/revert boundary sync with `#7` |
| Plugin | `opencode-vibe-agent#6` / `#7` | Cold text reseed on fork/revert loses tool/cache state | Integrated native `session/fork` & `_rewind/to` (`src/acp/client.ts`, `src/acp/sessions.ts`) |
| Plugin | `opencode-vibe-agent#8` | Fails to load on Node strip-safe TypeScript / release hygiene | Removed TS parameter properties across `src/` and fixed release/CI hygiene |
| Plugin | `opencode-vibe-agent#10` | `question` capped at 60s via MCP bridge | Integrated native ACP `elicitation.form` (`src/acp/elicitation.ts`, `src/acp/forms.ts`) + wired through pre-warmed spare child |
| Plugin | `opencode-vibe-agent#12` | Fails on Node/Electron on Windows without `bun:ffi` | Added uncontained `taskkill` fallback for non-Bun hosts while keeping Bun fail-closed containment |
| OpenCode | `anomalyco/opencode#67116` / `#67129` | AISDK cache reuses disposed plugin generation after reload | Exported & tested atomic cache reset on hook register/dispose (`patches/opencode-core-aisdk.patch`) |
| OpenCode | `anomalyco/opencode#67166` | Context meter overcounts cumulative turn tokens & triggers false compactions | Exported & tested `contextTokens` extraction from `providerMetadata` in `aisdk.ts` + emission from `convert.ts` |
| Vibe ACP | `mistralai/mistral-vibe#1703` | No ACP `systemPrompt` capability; `/name` in system prompt triggers unintended skills | Exported & tested append-mode `systemPrompt` in `vibe-acp` + plugin client support when advertised (`patches/mistral-vibe-acp.patch`) |
| Vibe ACP | `mistralai/mistral-vibe#1704` | `session/set_config_option` mutates shared `config.toml` across parallel workers | Exported & tested `_meta.sessionOnly` support in `vibe-acp` + plugin `sessionOnlyConfig` wiring |

## 2. Token & Performance Optimizations

1. **ACP `systemPrompt` isolation (`#1703`)**: Moves `<opencode-system>` out of the first user turn into ACP `systemPrompt` when advertised, eliminating unintended `/skill` expansions and separating system tokens.
2. **Native `session/fork` & `_rewind/to` (`#7`)**: Preserves server-side KV/prefix cache instead of re-sending full conversation transcripts on branch/revert.
3. **Accurate `contextTokens` reporting (`#67166`)**: Prevents false >100% context occupancy readings and premature OpenCode compaction loops.
4. **LRU Image SHA-256 cache (`src/model/prompt.ts`)**: Caches SHA-256 digests of base64 image attachments (128-entry LRU) so multi-turn image sessions do not re-hash multi-MB payloads on every turn.
5. **Single-pass user block rendering (`src/model/prompt.ts`)**: Reuses the rendered `<user>` string instead of building it twice per user message.
6. **Non-blocking async scratch cleanup (`src/temp.ts`)**: Replaces synchronous `Atomics.wait` stalls with async event-loop-friendly retries.
7. **Session-scoped config (`#1704`)**: Eliminates cross-worker `config.toml` lock/write churn when `vibe-acp` supports `sessionOnlyConfig`.

## 3. Local-Only Isolation

All configuration, tests, and runtime state stay inside this project folder (`./opencode.json`, `./scripts/local-opencode.sh` using `.opencode-local/`). Global `~/.config/opencode/` is never modified.
