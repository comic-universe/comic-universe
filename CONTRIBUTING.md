# Contributing

Thanks for helping. Changes are welcome as pull requests against `main`:
merged, they reach every user with the next release and stay maintained with
the rest of the app.

## Before you start

- For anything larger than a fix, open an issue or ask on
  [Discord](https://discord.gg/gPsQkDGDfc) first, so the work fits where the
  app is going.
- Changes that add sources of unauthorized content, or links to them, are not
  accepted: see the [content policy](docs/POLICY.md).
- New sources belong in a plugin, not in the app: start from the
  [plugin template](https://github.com/comic-universe/comic-universe-plugin-template).

## Setting up

Install [Node.js](https://nodejs.org) 22 or later, [Rust](https://rustup.rs)
(stable) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/),
then:

```sh
npm ci
npm run tauri dev
```

The app runs its own REST API on `127.0.0.1:8787`, and the interface reads
all its data through it: [Architecture](docs/ARCHITECTURE.md).

## Conventions

- **TypeScript and React** in `src/`, Rust in `src-tauri/src/`.
- **Text goes through i18next:** add every new string to each locale in
  `src/i18n/locales/` (en, pt-BR, pt-PT, es).
- **Layouts work from phone width up.** Check changes on a phone-sized
  window, a desktop window and, for touch, an Android device or emulator.
- **Data** reaches the interface through the REST API and TanStack Query,
  never through Tauri `invoke` (that is for native features only).
- **Rust:** no `unwrap()` outside tests; new behaviour comes with a test.

## Before opening the pull request

```sh
npm run build
cd src-tauri && cargo test && cargo clippy
```

- Describe what changed for users and how you tested it (systems, devices).
- Add a line to `CHANGELOG.md` if users will notice the change.
- Keep the version untouched: releases set it with `tools/version.sh`.

## Releases

The maintainer chooses the version and makes releases: `tools/version.sh set
X.Y.Z`, a `## X.Y.Z` section in `CHANGELOG.md` (it becomes the release notes),
then a `vX.Y.Z` tag for a stable release or `vX.Y.Z-beta.N` for a
pre-release. `.github/workflows/release.yml` builds every platform and
publishes the release.

## License

By contributing, you agree that your contribution is licensed under
[GPL-3.0-or-later](LICENSE), like the rest of the app. Contributors are
credited in [CONTRIBUTORS.md](CONTRIBUTORS.md) and in the release notes.
