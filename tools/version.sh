#!/bin/sh
# The app's version, kept the same everywhere it is written down.
#   tools/version.sh                      print it (and fail if the files disagree)
#   tools/version.sh set X.Y.Z            write X.Y.Z everywhere
#   tools/version.sh check [vX.Y.Z[-pre]] fail if the files disagree, or differ from a tag
# Releasing: tools/version.sh set X.Y.Z, add the CHANGELOG.md section, commit, then
# `git tag vX.Y.Z && git push origin vX.Y.Z` (a stable release) or
# `git tag vX.Y.Z-beta.N && git push origin vX.Y.Z-beta.N` (a prerelease); see release.yml.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"

versions() {
    printf 'package.json %s\n' "$(sed -n 's/^  "version": "\([0-9.]*\)",$/\1/p' package.json)"
    printf 'package-lock.json %s\n' "$(sed -n '3s/^  "version": "\([0-9.]*\)",$/\1/p' package-lock.json)"
    printf 'src-tauri/tauri.conf.json %s\n' "$(sed -n 's/^  "version": "\([0-9.]*\)",$/\1/p' src-tauri/tauri.conf.json)"
    printf 'src-tauri/Cargo.toml %s\n' "$(sed -n 's/^version = "\([0-9.]*\)"$/\1/p' src-tauri/Cargo.toml | head -1)"
    printf 'src-tauri/Cargo.lock %s\n' "$(sed -n '/^name = "comic-universe-tauri"$/{n;s/^version = "\([0-9.]*\)"$/\1/p;}' src-tauri/Cargo.lock)"
}

check() {
    v=$(versions | awk 'NR == 1 {print $2}')
    bad=$(versions | awk -v v="$v" '$2 != v')
    if [ -n "$bad" ]; then
        echo "version mismatch (package.json has $v):" >&2
        echo "$bad" >&2
        exit 1
    fi
    # vX.Y.Z, or a prerelease vX.Y.Z-beta.N of the same version
    if [ -n "${1:-}" ] && [ "${1%%-*}" != "v$v" ]; then
        echo "tag $1 does not match the version in the files ($v)" >&2
        exit 1
    fi
    echo "$v"
}

# in place, with BSD and GNU sed alike
edit() {
    sed -i.bak "$1" "$2" && rm -f "$2.bak"
}

case "${1:-}" in
"") check ;;
check) check "${2:-}" ;;
set)
    new=${2:?usage: tools/version.sh set X.Y.Z}
    echo "$new" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || { echo "not X.Y.Z: $new" >&2; exit 1; }
    edit "s/^  \"version\": \"[0-9.]*\",$/  \"version\": \"$new\",/" package.json
    edit "3s/^  \"version\": \"[0-9.]*\",$/  \"version\": \"$new\",/" package-lock.json
    # the root package's entry in package-lock.json ("packages" -> "")
    edit "/^    \"\": {$/,/^    }/s/^      \"version\": \"[0-9.]*\",$/      \"version\": \"$new\",/" package-lock.json
    edit "s/^  \"version\": \"[0-9.]*\",$/  \"version\": \"$new\",/" src-tauri/tauri.conf.json
    # the first version line is the [package] one (sed has no portable "first match only")
    awk -v v="$new" '!done && /^version = "[0-9.]*"$/ {print "version = \"" v "\""; done = 1; next} {print}' \
        src-tauri/Cargo.toml > src-tauri/Cargo.toml.new
    mv src-tauri/Cargo.toml.new src-tauri/Cargo.toml
    edit "/^name = \"comic-universe-tauri\"$/{n;s/^version = \"[0-9.]*\"$/version = \"$new\"/;}" src-tauri/Cargo.lock
    check
    ;;
*)
    echo "usage: tools/version.sh [check [tag] | set X.Y.Z]" >&2
    exit 2
    ;;
esac
