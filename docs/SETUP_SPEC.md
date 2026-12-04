# Setup spec: Mistral Vibe in OpenCode through a patched `vibe-acp`

This spec covers how to run Mistral Vibe models in OpenCode on a Vibe subscription. It describes the setup before the change, what it needed, what was changed and how it runs now. It also covers rebuilding the setup and keeping it working across upgrades. [ARCHITECTURE.md](ARCHITECTURE.md) is the design contract for the plugin itself, and [EVALUATION_AND_PLAN.md](EVALUATION_AND_PLAN.md) lists the issues it fixes.

Verified on 2026-12-04 with OpenCode 2.4.4, `vibe-acp` 3.2.1 with fork commit [`1f83629d`](https://github.com/vskrch/mistral-vibe/commit/1f83629d) applied, and this plugin at 0.4.0.

| | Before | Now |
| --- | --- | --- |
| Route to Mistral | Vibe key sent straight to `api.mistral.ai/v1` | the official `vibe-acp` runtime over ACP |
| Result | every request returns **HTTP 402** | replies arrive at **cost 0**, on the subscription |
| Skills that run uninvited | 6 on a no-tools prompt (stock `vibe-acp`) | **0** |
| `~/.vibe/config.toml` | rewritten by each model pick (stock `vibe-acp`) | **never written** |
| Title and compaction | on the failing direct provider | on a separate non-Vibe model |

## 1. Before

There were two routes. The configured one failed. The other worked, but on a stock runtime it had two defects.

```mermaid
flowchart LR
  subgraph A["Route A: the configured provider"]
    direction TB
    M1["model: mistral-vibe/zai-glm-5-3<br/>AI SDK Mistral provider + Vibe key file"]
    T1["title and compaction<br/>on the same provider"]
  end
  M1 --> API["api.mistral.ai/v1<br/>chat/completions"]
  T1 --> API
  API --> X1(["HTTP 402<br/>billing_api_budget_exhausted"]):::bad

  subgraph B["Route B: this plugin on stock vibe-acp 3.2.1"]
    direction TB
    P1["vibe-agent plugin"] --> V1["vibe-acp 3.2.1, stock<br/>no systemPrompt, no session-only config"]
  end
  V1 --> W1(["replies on the subscription, cost 0"]):::ok
  V1 --> I1(["OpenCode's skill list rides in the first user turn<br/>so Vibe runs every /name it contains"]):::warn
  V1 --> I2(["each model pick rewrites ~/.vibe/config.toml<br/>and changes the plain vibe CLI's default"]):::warn

  classDef bad fill:#fde2e1,stroke:#c62828,color:#7f1d1d
  classDef warn fill:#fff4d6,stroke:#b7791f,color:#5f370e
  classDef ok fill:#e3f6e8,stroke:#2f855a,color:#1c4532
```

Observed on 2026-12-04:

- **Route A.** `GET /v1/models` accepts the Vibe key, but `POST /v1/chat/completions` returns `402 billing_api_budget_exhausted`. Mistral no longer serves Vibe subscription keys as general API keys.
- **Route B, first defect ([mistral-vibe#1703](https://github.com/mistralai/mistral-vibe/issues/1703)).** A prompt asking for one word triggered 6 `skill` calls. Some skill descriptions in `~/.agents/skills` mention `/caveman…`. Stock `vibe-acp` has no ACP `systemPrompt`, so the plugin has to send OpenCode's system prompt, skill list included, inside the first user turn. Vibe's slash-command preprocessing then executes each `/name` it finds.
- **Route B, second defect ([mistral-vibe#1704](https://github.com/mistralai/mistral-vibe/issues/1704)).** One session rewrote `active_model` and added a `[[models]] thinking = "max"` entry in `~/.vibe/config.toml`. Parallel sessions on different models race on that file.

## 2. What was needed

| Need | Why | Met by |
| --- | --- | --- |
| Run on the subscription, never on the API budget | Route A fails with 402 | the plugin; its credential gate refuses any plan other than chat, any key not scoped `vibe`, and pay-as-you-go when it is on ([ARCHITECTURE §5](ARCHITECTURE.md#5-credentials-and-billing)) |
| Keep OpenCode's system prompt out of the user turn | uninvited skill runs (#1703) | ACP `systemPrompt` in append mode, from the fork |
| Keep model picks inside the session | shared `config.toml` writes (#1704) | `_meta.sessionOnly` on `session/set_config_option`, from the fork |
| Run title and compaction on a non-Vibe model | the provider serves primary requests only | `agents.title` and `agents.compaction` |
| No regressions | other providers, plugins and the `vibe` CLI keep working | side-by-side runtime with pinned dependencies, plus before-and-after diffs (§5) |

## 3. What was done

```mermaid
flowchart LR
  subgraph R["1. Patched runtime, built once beside the stock install"]
    direction TB
    W["PyPI wheel<br/>mistral-vibe 3.2.1"] --> VENV
    C["exact dependency versions<br/>of the stock uv tool env"] --> VENV
    P["patches/mistral-vibe-acp.patch<br/>vibe/ part only, 5 Python files<br/>same as fork commit 1f83629d"] --> VENV
    VENV["~/.local/share/vibe-acp-patched/venv<br/>bin/vibe-acp"]:::ok
  end
  subgraph G["2. ~/.config/opencode/opencode.json"]
    direction TB
    G1["+ plugins: this checkout<br/>options.binary = patched vibe-acp"]:::ok
    G2["model = vibe-agent/zai-glm-5-3"]:::ok
    G3["+ agents.title and agents.compaction<br/>= opencode/deepseek-v4.1-flash-free"]:::ok
    G4["- dead mistral-vibe provider"]:::bad
  end
  subgraph Q["3. Project config"]
    D1["- duplicate plugin entry<br/>without the binary option"]:::bad
  end
  VENV -. "options.binary" .-> G1
  STOCK["stock uv tool install<br/>still serves the vibe CLI, unchanged"]:::neutral

  classDef ok fill:#e3f6e8,stroke:#2f855a,color:#1c4532
  classDef bad fill:#fde2e1,stroke:#c62828,color:#7f1d1d
  classDef neutral fill:#edf2f7,stroke:#718096,color:#1a202c
```

**Why remove the project entry.** OpenCode does not merge two entries for the same plugin: a project `opencode.json` that lists it again loads a second copy. In that folder, the copy without `binary` won and resolved the stock runtime, which brought both defects back. Keep one entry, the global one, or give every entry the same `options`.

### Rebuild the patched runtime

The block below was run as written on 2026-12-04, and its output matched the installed copy file for file. It needs the stock runtime from `uv tool install mistral-vibe`, at version 3.2.1.

```sh
CHECKOUT=/absolute/path/to/opencode-mistral-acp
STOCK="$HOME/.local/share/uv/tools/mistral-vibe"
DEST="$HOME/.local/share/vibe-acp-patched"

mkdir -p "$DEST"
PY=$(readlink "$STOCK/bin/python")                    # the stock tool's interpreter (Homebrew's version-stable link on macOS)
uv pip freeze --python "$STOCK/bin/python" > "$DEST/constraints.txt"
uv venv --python "$PY" "$DEST/venv"
uv pip install --python "$DEST/venv/bin/python" -c "$DEST/constraints.txt" mistral-vibe==3.2.1
SITE=$("$DEST/venv/bin/python" -I -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')
(cd "$SITE" && git apply -p1 --include='vibe/*' "$CHECKOUT/patches/mistral-vibe-acp.patch")

VIBE_ACP_PATH="$DEST/venv/bin/vibe-acp" bun run --cwd "$CHECKOUT" doctor   # expect systemPrompt and sessionOnlyConfig: true
```

`git apply` refuses a patch that does not fit, so a version mismatch fails loudly instead of producing a half-patched runtime. Building the fork from source also needs its Rust `vibe-rs` step; the wheel ships the compiled part, which is why this block patches the wheel instead.

### Global configuration

```jsonc
{
  "model": "vibe-agent/zai-glm-5-3",
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-mistral-acp",
      // absolute path to the patched runtime; "~" is not expanded
      "options": { "binary": "/Users/you/.local/share/vibe-acp-patched/venv/bin/vibe-acp" }
    }
  ],
  "agents": {
    "title": { "model": "opencode/deepseek-v4.1-flash-free" },
    "compaction": { "model": "opencode/deepseek-v4.1-flash-free" }
  }
}
```

Any provider you already use works for `title` and `compaction`, but it must not be a `vibe-agent` model.

## 4. How it runs

```mermaid
flowchart TB
  U["You<br/>TUI, desktop app or opencode run"] --> S["opencode serve<br/>background service"]
  S --> PL["vibe-agent plugin<br/>loaded once, from the global config"]
  S --> TA["title and compaction agents"] --> ZEN["opencode/deepseek-v4.1-flash-free"]:::neutral
  PL -- "stdio ACP<br/>one child per session<br/>plus one pre-started spare per folder" --> VA["patched vibe-acp"]:::ok
  VA -- "OpenCode tools through<br/>the plugin's private MCP bridge" --> PL
  VA -- "Vibe sign-in from the OS keyring" --> MV["Mistral Vibe backend<br/>subscription allowance"]:::ok
  VA -. "session-only: never written" .-> CFG["~/.vibe/config.toml"]:::neutral
  CLI["plain vibe CLI"] --> STOCK["stock uv tool install"]:::neutral
  STOCK --> CFG

  classDef ok fill:#e3f6e8,stroke:#2f855a,color:#1c4532
  classDef neutral fill:#edf2f7,stroke:#718096,color:#1a202c
```

One turn, from the first prompt of a session:

```mermaid
sequenceDiagram
  autonumber
  participant OC as OpenCode
  participant PL as vibe-agent plugin
  participant VA as vibe-acp (patched)
  participant MV as Mistral Vibe
  OC->>PL: first prompt of the session
  PL->>VA: initialize
  VA-->>PL: capabilities, including systemPrompt and sessionOnlyConfig
  PL->>VA: session/new with systemPrompt.append = OpenCode's system prompt
  Note over PL,VA: the skill list stays out of the user turn, so no /name executes (fix for 1703)
  PL->>VA: session/set_config_option model and thinking, _meta.sessionOnly = true
  Note over VA: applies to this session only, config.toml untouched (fix for 1704)
  PL->>VA: _identity/read and _account/read
  VA-->>PL: chat plan, vibe-scoped key, pay-as-you-go off
  Note over PL: any other answer refuses the request before inference
  PL->>VA: session/prompt
  VA->>MV: inference on the subscription
  MV-->>VA: streamed reply
  VA-->>PL: session/update with text, tool calls and usage
  PL-->>OC: AI SDK stream, with usage reported at cost 0
```

**Cost of the spare runtime.** Each `vibe-acp` process takes about 160 to 240 MB. The pre-started spare makes the first reply faster. Set `"prestart": false` in the plugin's `options` to stop keeping one per folder.

## 5. Verification

| Check | Result |
| --- | --- |
| Patched files | exactly 5 files differ from the stock install, each byte-identical to fork commit `1f83629d` |
| Dependencies | all 95 package versions identical to the stock `uv tool` env |
| Fork tests, `tests/acp` and `tests/app_server`, about 11,000 tests | **0 regressions**: no test passes on stock and fails on patched. The fix's own tests pass only on patched. Both runs share 9 failures that come from testing an installed wheel instead of the source tree. |
| `bun run doctor` | `systemPrompt: true`, `sessionOnlyConfig: true` |
| Model list after the change | gained the `vibe-agent` models; the only removals were the 2 dead `mistral-vibe` models |
| Startup log | no new warnings or errors; every local plugin still loads; `runtime.resolved` names the patched binary |
| Live prompt, default model | correct reply, 0 skill calls, cost 0, `~/.vibe/config.toml` unchanged |
| Title agent | names new sessions; no title request reaches Vibe |
| This repo | `bun run check` passes: lint, duplication check, typecheck, tests |

## 6. Upgrades and persistence

Nothing in this setup lives inside OpenCode's install, so upgrading OpenCode leaves it alone. These events need attention:

| Event | Effect | What to do |
| --- | --- | --- |
| `opencode upgrade` (OpenCode only offers updates by default; it installs one only if `update` is set to `auto`) | Replaces the binary only. The config, this checkout and the patched runtime stay. The plugin is built against `@opencode/plugin` 2.4.2, so a later OpenCode release can break the plugin API. | Restart, then run `bun run doctor`, `opencode models \| grep vibe-agent` and one prompt. |
| Config change while OpenCode runs | The service hot-reloads the plugin, and each reload is where [opencode#67116](https://github.com/anomalyco/opencode/issues/67116) can reuse a disposed copy. | Run `opencode service restart` when no session is mid-turn. |
| `uv tool upgrade mistral-vibe` | Updates only the stock runtime used by the `vibe` CLI; the patched copy stays at 3.2.1. | When a release ships both fixes, drop the patched copy (see Rollback). Until then, re-port the patch to the new version. |
| Homebrew Python patch release | The venv uses the version-stable `opt` link, so it keeps working. | Nothing. |
| Removing the Python the stock tool uses (Homebrew's `python@3.13` here) | Breaks the stock tool env and this venv alike. | Reinstall the stock tool, then rebuild (§3). |
| Moving the checkout or switching its branch | OpenCode loads whatever is checked out at the configured path. | Keep that checkout on a branch you trust, or point the entry at a published package. |
| New machine | The global config and the venv live outside this repo. | Follow §3. |

## 7. Rollback

1. In `~/.config/opencode/opencode.json`, remove the plugin entry and point `model`, `agents.title` and `agents.compaction` at other providers.
2. Delete `~/.local/share/vibe-acp-patched`.
3. Run `opencode service restart`.

Drop the patched runtime once Mistral ships both fixes: delete the folder and the `options.binary` entry, and the plugin falls back to the stock `vibe-acp` on `PATH`.
