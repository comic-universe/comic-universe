#!/bin/sh
# tools/release_notes.sh vX.Y.Z[-beta.N]: prints a release's notes, its own section of
# CHANGELOG.md: `## X.Y.Z` (what changed since the last stable version) or `## X.Y.Z-beta.N` (what
# changed since the beta before it). Fails without one. For release.yml and discord_release.sh.
set -eu
tag=${1:?usage: release_notes.sh vX.Y.Z[-beta.N]}
cd "$(dirname "$0")/.."
notes=$(awk -v v="${tag#v}" '/^## / {on = $0 == "## " v || index($0, "## " v " ") == 1; next} on' CHANGELOG.md)
[ -n "$(printf '%s' "$notes" | tr -d '[:space:]')" ] || { echo "CHANGELOG.md has no section for ${tag#v}" >&2; exit 1; }
printf '%s\n' "$notes"
