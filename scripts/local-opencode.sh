#!/usr/bin/env bash
set -euo pipefail

# Runs OpenCode strictly local to this repository directory without reading or
# mutating global ~/.config/opencode or ~/.local/share/opencode state.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL_DIR="$ROOT/.opencode-local"

mkdir -p "$LOCAL_DIR/config/opencode" "$LOCAL_DIR/data" "$LOCAL_DIR/state" "$LOCAL_DIR/cache"

if [ ! -f "$LOCAL_DIR/config/opencode/opencode.json" ]; then
  cat > "$LOCAL_DIR/config/opencode/opencode.json" <<JSON
{
  "\$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "$ROOT" }
  ]
}
JSON
fi

unset OPENCODE_CONFIG OPENCODE_CONFIG_DIR OPENCODE_CONFIG_CONTENT
export XDG_CONFIG_HOME="$LOCAL_DIR/config"
export XDG_DATA_HOME="$LOCAL_DIR/data"
export XDG_STATE_HOME="$LOCAL_DIR/state"
export XDG_CACHE_HOME="$LOCAL_DIR/cache"

exec opencode "$@"
