#!/usr/bin/env bash
set -euo pipefail

SOURCE_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
PLUGIN_DIR="$CONFIG_HOME/opencode/plugins/provider-manager"
BACKUP_ROOT="$CONFIG_HOME/opencode/plugin-backups"

mkdir -p "$(dirname -- "$PLUGIN_DIR")"

# Keep backups outside the plugins directory, or OpenCode loads them as extra copies of the plugin.
if [[ -e "$PLUGIN_DIR" ]]; then
  BACKUP_DIR="$BACKUP_ROOT/provider-manager.$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$BACKUP_ROOT"
  mv -- "$PLUGIN_DIR" "$BACKUP_DIR"
  printf 'Existing plugin directory backed up to: %s\n' "$BACKUP_DIR"
fi

mkdir -p "$PLUGIN_DIR"
cp -a "$SOURCE_DIR/package.json" "$SOURCE_DIR/README.md" "$SOURCE_DIR/src" "$PLUGIN_DIR"/
# Remove inherited special bits (for example, a setgid bit from a shared source directory).
chmod -R a-s "$PLUGIN_DIR"
find "$PLUGIN_DIR" -type d -exec chmod 700 {} +
find "$PLUGIN_DIR" -type f -exec chmod 600 {} +

printf '\nInstalled Provider Manager: %s\n' "$PLUGIN_DIR"
printf 'Restart OpenCode, then run /provider.\n'
