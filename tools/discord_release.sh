#!/bin/sh
# tools/discord_release.sh vX.Y.Z[-beta.N]: posts a release to the Discord server, from the
# version's section of CHANGELOG.md (a beta uses its version's section): stable releases to
# #releases (DISCORD_RELEASES_WEBHOOK), betas to #beta-releases (DISCORD_BETA_RELEASES_WEBHOOK).
# Both are webhook URLs, kept as repository secrets; release.yml calls this after publishing,
# discord-release.yml posts one again. DRY_RUN=1 prints the channel and the post instead.
#
# Plain text: lines are joined, links and bold dropped. Sent with flags 4 (no link previews).
set -eu
tag=${1:?usage: discord_release.sh vX.Y.Z[-beta.N]}
repo=comic-universe/comic-universe
v=${tag#v}
v=${v%%-*}
cd "$(dirname "$0")/.."
# pinned to a commit: Discord keeps an image by its URL
icon="https://raw.githubusercontent.com/$repo/6fbaff8/src-tauri/icons/128x128%402x.png"

notes=$(awk -v v="$v" '/^## / {on = $0 == "## " v || index($0, "## " v " ") == 1; next} on' CHANGELOG.md)
[ -n "$(printf '%s' "$notes" | tr -d '[:space:]')" ] || { echo "CHANGELOG.md has no notes for $tag" >&2; exit 1; }

version=$(printf '%s' "${tag#v}" | sed 's/-beta\./ Beta /')
head=$(printf '%s\n' "$notes" | awk -v version="$version" '
    function plain(s,   out, i) { # **bold** and [text](url) -> their text
        gsub(/\*\*/, "", s)
        out = ""
        while (match(s, /\[[^]]*\]\([^)]*\)/)) {
            i = index(substr(s, RSTART), "](")
            out = out substr(s, 1, RSTART - 1) substr(s, RSTART + 1, i - 2)
            s = substr(s, RSTART + RLENGTH)
        }
        return out s
    }
    function flush() {
        if (cur == "") return
        if (point) new = new "\n• " plain(cur)
        else if (new == "") summary = summary "\n" plain(cur) "\n"
        else after = after "\n" plain(cur) "\n"
        cur = ""; point = 0
    }
    /^[[:space:]]*$/ { flush(); next }
    /^- / { flush(); cur = substr($0, 3); point = 1; next }
    { sub(/^[[:space:]]+/, ""); cur = cur == "" ? $0 : cur " " $0 }
    END {
        flush()
        print "Comic Universe " version " is out 📚"
        if (summary != "") printf "%s", summary
        if (new != "") print "\nWhat'"'"'s new" new
        if (after != "") printf "%s", after
    }')

case "$tag" in
*-*) channel=beta-releases secret=DISCORD_BETA_RELEASES_WEBHOOK webhook=${DISCORD_BETA_RELEASES_WEBHOOK:-}
    tail="
Download: https://github.com/$repo/releases/tag/$tag

This is a beta. The app offers it if you turned on beta versions in Settings → About. Found a problem? Tell us in bug-reports." ;;
*) channel=releases secret=DISCORD_RELEASES_WEBHOOK webhook=${DISCORD_RELEASES_WEBHOOK:-}
    tail="
Download: https://www.comicuniverse.app/en/download

The app offers the update by itself. Install it over the previous version: your library and settings are kept." ;;
esac

# Discord's limit is 2000 characters: long notes lose their last points (the release page has
# them), never the download link
body="$head
$tail"
if [ "$(printf '%s' "$body" | wc -m)" -gt 2000 ]; then
    all="
Everything new: https://github.com/$repo/releases/tag/$tag"
    [ "$tail" = "${tail#*"/releases/tag/"}" ] || all=
    room=$((1950 - $(printf '%s' "$tail$all" | wc -m)))
    # awk may count bytes, never fewer than characters: the cut stays inside the limit
    head=$(printf '%s\n' "$head" | awk -v room="$room" '{n += length($0) + 1; if (n > room) exit; print}')
    body="$head
…
$all
$tail"
fi

json=$(jq -n --arg content "$body" --arg avatar "$icon" \
    '{username: "Comic Universe", avatar_url: $avatar, content: $content, flags: 4, allowed_mentions: {parse: []}}')
if [ "${DRY_RUN:-}" = 1 ]; then
    printf '#%s\n\n%s\n' "$channel" "$body"
    exit 0
fi
[ -n "$webhook" ] || { echo "$secret is not set: not posted"; exit 0; }
printf '%s' "$json" | curl -sS -f -o /dev/null -w "Posted to #$channel (%{http_code})\n" \
    -H 'Content-Type: application/json' -H 'User-Agent: comic-universe release' \
    --data @- "$webhook?wait=true"
