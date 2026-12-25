<p align="center">
  <img src="src-tauri/icons/icon.png" width="140" alt="Comic Universe: a yellow comic speech bubble with the app's name">
</p>

<h1 align="center">Comic Universe</h1>

<p align="center">
  A free, ad-free reader for comics and manga on Windows, macOS, Linux and Android.
</p>

<p align="center">
  <a href="https://www.comicuniverse.app"><img src="https://img.shields.io/badge/website-comicuniverse.app-facc15" alt="Website"></a>
  <a href="https://github.com/comic-universe/comic-universe/releases"><img src="https://img.shields.io/github/v/release/comic-universe/comic-universe?include_prereleases&label=release" alt="Latest release"></a>
  <a href="https://github.com/comic-universe/comic-universe/actions/workflows/ci.yml"><img src="https://github.com/comic-universe/comic-universe/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://discord.gg/gPsQkDGDfc"><img src="https://img.shields.io/badge/Discord-join-5865F2?logo=discord&logoColor=white" alt="Discord"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-blue" alt="License: GPL-3.0-or-later"></a>
</p>

<p align="center">
  <a href="https://github.com/sponsors/PabloVSouza"><img src="https://img.shields.io/badge/Sponsor-GitHub-EA4AAA?logo=githubsponsors&logoColor=white" alt="Sponsor on GitHub"></a>
  <a href="https://buymeacoffee.com/macboybr"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-support-FFDD00?logo=buymeacoffee&logoColor=black" alt="Buy Me a Coffee"></a>
  <br><sub>Free, and staying free. <a href="#supporting-the-project">Support is optional</a>.</sub>
</p>

Comic Universe is a reader. It keeps your library, follows your progress
chapter by chapter, and gives you a reader that fits each kind of comic:
pages for comics and manga, a vertical strip for webtoons. It does **not**
host or provide comics: plugins connect it to sources, and you decide which
ones to add.

Comic Universe 3.0 is a new app, rebuilt from scratch with
[Tauri](https://tauri.app): smaller, faster, and on Android too.

## Features

- **Windows, macOS, Linux and Android** from one app, with layouts for
  desktops, tablets and phones.
- **Plugins** add sources. [AniList](https://comic-universe-plugin-anilist.vercel.app)
  comes built in for titles, covers and descriptions; other plugins are
  added from a link their author shares.
- **Library** as a list beside the comic or a full-window catalog of covers.
- **Search** across all your plugins at once, with filters that are
  remembered between searches.
- **Reader** with page and vertical (webtoon) modes, left-to-right or
  right-to-left, double pages on wide screens, pull to go to the next
  chapter, and progress saved per chapter, even on long strips.
- **Touch friendly:** larger controls, the Android back button and gesture,
  and pages that stay clear of the system bars.
- **Update notices:** the app tells you when a new version is out, with what
  changed.
- **One account:** you sign in with a free Comic Universe account. Syncing
  your plugins and reading progress between devices is coming.

## Getting started

1. **Create an account** at [comicuniverse.app](https://www.comicuniverse.app).
   It's free, and it's how the app signs you in.
2. **Download the app** from the [website](https://www.comicuniverse.app/en/downloads)
   or the [releases page](https://github.com/comic-universe/comic-universe/releases):

   | System | File |
   |---|---|
   | Windows 10 and 11 (x64) | `-windows-x64-setup.exe` |
   | macOS (Apple Silicon and Intel) | `-mac-universal.dmg` |
   | Linux (x86_64) | `-linux-x86_64.AppImage`, or `-linux-amd64.deb` for Debian and Ubuntu |
   | Android (arm64) | `-android-arm64.apk` |

   The desktop apps aren't signed by Apple or Microsoft yet. On macOS, the
   first time, open System Settings → Privacy & Security and choose
   **Open Anyway**. On Windows, choose SmartScreen's **More info** →
   **Run anyway**. On Android, allow your browser or file manager to install
   apps when it asks. On Linux, make the AppImage executable
   (`chmod +x`) before running it.
3. **Sign in, add plugins and read.**

Releases come in two channels: **stable** (`vX.Y.Z`) and **pre-release**
(`vX.Y.Z-beta.N`), which gets new features first. The app checks for new
stable versions; turn on **Get beta versions** in Settings → About for the
others too (a beta has it on from the start).

Coming from Comic Universe 2? 3.0 is a separate app with its own library:
your v2 data is left untouched, and v2 is no longer updated. Its code is on
the [`v2`](https://github.com/comic-universe/comic-universe/tree/v2) branch.

## Plugins

A plugin is a small web API that the app calls: metadata, search, details,
chapters and pages. Anyone can write one, host it anywhere, and share its
address. Start from the
[plugin template](https://github.com/comic-universe/comic-universe-plugin-template).

Plugins are made by their authors. Only add plugins you trust, and read only
content you have the right to access: see the [content policy](docs/POLICY.md).

## Building from source

You need [Node.js](https://nodejs.org) 22 or later, [Rust](https://rustup.rs)
(stable) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/)
for your system.

```sh
npm ci
npm run tauri dev                                # the desktop app, with hot reload
npm run tauri build                              # an installer for this system
npx tauri android build --apk --target aarch64   # the Android app (needs the Android SDK and NDK)
```

Checks that CI runs: `npm run build`, `cargo test` and `cargo audit` in
`src-tauri/`, and `npm audit`. How the app is put together:
[Architecture](docs/ARCHITECTURE.md). How to send a change:
[Contributing](CONTRIBUTING.md).

## Community and help

- **Discord:** [discord.gg/gPsQkDGDfc](https://discord.gg/gPsQkDGDfc), for
  help, ideas and news.
- **Bugs and ideas:** [GitHub issues](https://github.com/comic-universe/comic-universe/issues).
  Please include your system, the app's version (in About) and the steps
  that lead to the problem.
- **Security problems:** report them privately, as [SECURITY.md](SECURITY.md)
  describes.
- **Contributing:** see [CONTRIBUTING.md](CONTRIBUTING.md).

## Supporting the project

Comic Universe is free and always will be: every feature is for everyone,
with no ads and nothing behind a paywall. If you'd like to support its
development, you can through
[GitHub Sponsors](https://github.com/sponsors/PabloVSouza) or
[Buy Me a Coffee](https://buymeacoffee.com/macboybr). Bug reports and
testing help just as much. Thank you!

## Respecting creators

Comic Universe contains no comics and doesn't host, index or endorse any
third-party source. The project never shares or links to unauthorized
copies, in issues, discussions or on Discord. Builds that bundle sources of
unauthorized content are not supported, and the project's name and logo may
not be used with them. Details: [Content policy](docs/POLICY.md).

## License

[GPL-3.0-or-later](LICENSE). It gives no rights to the project's name or
logo (GPL-3.0 section 7(e)): see the [content policy](docs/POLICY.md#the-name-and-logo).
The libraries the app includes keep their own licenses:
[Third-party software](THIRD-PARTY.md). Comic Universe 2.x and earlier were
released under the MIT license, which still applies to those versions.
Plugins are separate programs with their own licenses; the plugin template is
MIT.
