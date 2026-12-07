#!/usr/bin/env bash
set -euo pipefail
CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
PLUGIN_DIR="$CONFIG_HOME/opencode/plugins/provider-manager"

if [[ ! -d "$PLUGIN_DIR" ]]; then
  printf 'Plugin directory not found: %s\n' "$PLUGIN_DIR"
  exit 0
fi

read -r -p "Remove plugin files at $PLUGIN_DIR? [y/N] " answer
if [[ "$answer" =~ ^[Yy]$ ]]; then
  rm -rf -- "$PLUGIN_DIR"
  printf 'Plugin files removed.\n'
  printf 'Provider records remain in OpenCode plugin storage; remove providers first with /provider if you want to delete those too.\n'
else
  printf 'Cancelled.\n'
fi
