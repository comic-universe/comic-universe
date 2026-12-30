# CLAUDE.md

Guidance for AI coding agents (Claude Code, Codex, ...) working in this
repository. `AGENTS.md` is a symlink to this file. The README is for readers;
for developers read [CONTRIBUTING.md](CONTRIBUTING.md) and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## What this is

Comic Universe 3, a free comic and manga reader for Windows, macOS, Linux and
Android, built with Tauri 2. It hosts no comics: plugins (small web APIs run by
their authors) connect it to sources. Related repositories:

- [comic-universe-website](https://www.comicuniverse.app): accounts, sign-in,
  downloads and the guide. The app needs a website account to sign in.
- [comic-universe-plugin-template](https://github.com/comic-universe/comic-universe-plugin-template)
  and the plugins (AniList is built in; others are added from a link on their page, never by typing an address).

Older versions: Comic Universe 2 (Electron, MIT) is on the `v2` branch and is
no longer updated; 3.0 keeps its own library and leaves v2 data alone.

## Layout

- `src/`: React 19, Vite, TypeScript, Tailwind CSS v4, shadcn/ui, Zustand
  (`stores/`), TanStack Query, i18next.
  - Imports use the aliases in `vite.config.ts` (`components`, `services`,
    `stores`, `hooks`, `providers`, `routes`, `@/`), not long relative paths.
  - `windows/`: the app's windows (Search, Plugins, About, Login, Register).
  - `services/restClient.ts`: every call to the local REST API.
  - `services/deepLink/`: `comic-universe://plugin/install?url=…` links.
- `src-tauri/src/`: Rust.
  - `domain`, `application`, `infrastructure`: JSON-document tables in SQLite
    (`comic_universe.db` in the app data folder) behind `DocumentService`.
  - `presentation/`: the axum REST API on `127.0.0.1:8787` (`/api`, OpenAPI at
    `/api/openapi`). `access.rs` only lets the app's own origins and loopback
    hosts in.
  - `plugins/`: every call to a plugin (address rules, a resolver that refuses
    local and private IPs, the HTTP client, reply cleaning).
  - `transfers/`: files read while they arrive (`ByteSource`): https with byte ranges,
    torrents (librqbit). Knows nothing about comics, so video can use it later.
  - `comic_files/`: the pages of a CBZ, CB7, CBT, PDF or loose images, from any `ByteSource`.
  - `downloads/`: the download manager (`/api/downloads`), on top of both.
  - `bootstrap/`: startup, app paths, the built-in plugins.
- `src-tauri/tauri.conf.json`: window, deep-link schemes and the content
  security policy.

## Commands

```sh
npm ci
npm run tauri dev                    # desktop app with hot reload
npm run build                        # type check and build the interface
cd src-tauri && cargo test && cargo clippy && cargo audit
npx tauri android build --apk --target aarch64
```

- `CU_DEV_DATA_DIR=<folder>` runs the app on a separate data folder, so tests
  don't touch your library.
- `REST_API_PORT` changes the local API port.
- `VITE_WEBSITE_API_BASE_URL` points the app at another website, e.g. a local one.

## Hard rules

* **Data goes through the REST API.** The interface reads and writes all data
  through `restClient.ts` and TanStack Query, never through Tauri `invoke`
  (that is for native features only).
* **Plugins only through Rust.** The interface never fetches a plugin's
  address itself: it calls `/api/plugins/inspect` and `/api/plugins/call`
  (`callPlugin`, `inspectPlugin`). Rust checks the address, allows only the
  known actions (`metadata`, `search`, `getDetails`, `getChapters`,
  `getPages`, `getFiles`, `getList`), limits sizes and cleans every reply before the app
  sees it. Keep it that way; don't add a way around it.
  * **Identity.** A plugin's `tag` says what it is, its address only where it is
    now. Its id is permanent: made from the address it was first added by
    (`plugin:<host>/<path>`) and kept when it moves (`accountId` in the record
    is the account's). Find plugins by id; never rebuild one from the address.
  * **Moving** (`plugins/moves.rs`, `pluginSync/movePlugin.ts`): a plugin writes
    its own tag, so a new address takes an installed plugin's place only when
    both addresses say so in their metadata (`address`, `previousAddresses`),
    checked in Rust once per app start, or when the user confirms it in the
    install sheet. Comics, downloads and settings stay. AniList's address is the
    app's own.
  * Names and tags in install links are ignored; every install goes through the
    confirmation sheet (`PluginInstallSheet`).
  * Plugins must be public `https` sites. Local and `http` addresses work
    only in debug builds (`cfg!(debug_assertions)`), for plugin development.
  * Built-in AniList (`plugin:anilist`) can't be replaced and is restored at
    startup.
  * **Plugin settings** (API keys, logins) come only in the install link
    (`&config=`, from the plugin's own setup page) and are confirmed in the
    install sheet. Rust keeps them in `plugin-config.json` in the settings
    folder (`plugins/config.rs`, mode 0600), outside `/api/db`, tied to the
    plugin's id and address, and sends them only to that address, in
    `X-Comic-Universe-Config`, never following a redirect with them. They never
    sync, never go to the website and are never shown or logged; the interface
    only learns which plugins have them (`GET /api/plugins/config`). A
    metadata `setup: { url, required }` opens only a page on the plugin's own
    site (`plugin_setup_page`). Apps before 3.1 ignore `config`, so a plugin
    must still install without it ("Needs setup").
* **Downloads** (`downloads/`, Settings → Downloads). Two kinds, one manager:
  - chapters a plugin gives as files (`features.files`, action `getFiles`): an https link or a
    torrent, entries tried in order. The reader opens them through `/api/downloads` and shows
    their pages as any other; without `keep` they are gone at the next start;
  - chapters given as pages, saved for offline (`pages.rs`): two at a time, then packed as the
    chapter's CBZ in the library (`offline_downloads.rs`) and gone from the list.
  - Interrupted downloads of pages go on at the next start unless the user paused them.
    Removing a comic removes its downloads.
  - Links are public `https` only. Torrents never seed once done, take no incoming connections,
    never touch local or private networks, and by default stay off mobile data on Android
    (`TorrentNetwork`). Keep all of that.
  - Formats are recognized by content, every page is checked to be an image, and sizes are
    limited. No RAR/CBR: its license isn't GPL-compatible.
* **Keep the content security policy tight** (`tauri.conf.json`). Images from
  new hosts go through the image proxy (`/api/proxy/image`), which also
  refuses local and private addresses.
* **Every string through i18next,** in all four locales in
  `src/i18n/locales/` (en, es, pt-BR, pt-PT). Some keys are flat and dotted
  (`"mainContent.nav.actions.read"`), so search for the whole key.
* **Layouts work from phone width up,** with touch in mind (long press shows
  icon button names). Check a phone-sized window, a desktop window and, for
  touch, Android.
  Android's bars cover the page's edges: `MainActivity` measures them and
  `utils/safeArea.ts` puts them in `--cu-safe-*` on `<html>`. Whatever touches the top or
  bottom edge, or scrolls to it, pads by them.
* **iOS closes the local API's socket** while the app is suspended:
  `presentation/local_listener.rs` opens it again on return. Requests can fail in
  between, so what the user would lose is kept and retried (`services/unsavedProgress.ts`).
* **Rust:** no `unwrap()` outside tests; new behaviour comes with a test.
* **Accounts and sync.** Signing in with a website account is required. Online
  sync is being designed: the account holds the user's plugins (by address),
  comics and reading progress, and a signed-in device follows the account.
  Plugins, library and reading progress sync (since 3.0.0-beta.6). Never
  describe the app as offline-only. Sync carries references only (addresses, ids, progress), never
  what plugins return.
* **Plugin sync** (`services/pluginSync/`, the website's `/api/account/plugins`):
  a change to a plugin goes to the account first and, if the account can't be
  reached, doesn't happen on the device either. Each sync makes the device
  match the account; a device uploads its own plugins only on its first sync.
  Built-in plugins and local `http` ones stay on the device. The plugin's name
  goes along for the website's account page only; devices never read it back.
* **Comics go with their plugin.** Only comics that come from a plugin sync. A
  comic depends on a plugin when the plugin gives its details or all its
  chapters (`ComicMetadata::depends_on_plugin`, mirrored by the website's
  `dependsOnPlugin`): removing that plugin removes the comic too, downloaded
  chapters included, after a warning that lists them. Reading progress stays.
* **Library and progress sync** (`services/librarySync/`, run by
  `PluginSyncBridge` after the plugins; the website's `/api/account/library`,
  `/api/account/progress`, `/api/account/sync`):
  - the account keeps each comic as references (`accountSourcesOf`): the plugin
    for its details and every plugin its chapters come from, with site ids.
    Comics from plugins that stay on the device never go;
  - comics the device saw on the account (`knownComicIds` in app_state
    `account_sync`) and the account dropped are removed here; others are sent;
    account comics missing here are rebuilt through their plugins
    (`addComicFromAccount`), a few per sync. Removing a comic goes to the
    account first (`removeComicFromAccount`);
  - progress is local first: the Rust `progress_sync` queues every reading
    (`progress_outbox:*`); the latest `readAt` wins; marking unread is a
    `cleared` reading; readings from the account are applied without being
    queued again. Devices pull with `after=<revision>`;
  - preferences (`comic-preferences:<comic id>`, `reading-preferences` for the
    defaults and `search-preferences` in app_state) sync the same way through the Rust `preferences_sync`, and a
    save merges into the saved settings;
  - the first sync after opening the app or signing in goes on until nothing
    more can be added, and Home shows a skeleton meanwhile (`useOpeningGate`).
    The wait must always end: on failure, offline, or when the user skips it;
  - the reader sends its progress on leaving a chapter (`syncWhileReading`),
    after the last page is saved here;
  - removals made on the website come through every sync; an empty account only
    empties the library when its revision went up;
  - each sync first asks `/api/account/sync` once and downloads only the parts whose
    `changed` mark moved; it runs every `syncEveryMinutes` only while the app is used.
    Keep an idle check at that one request: it is what the servers cost;
  - `useAccountSync` runs a full sync (the bridge, and **Sync now** in the
    menu); the avatar shows a spinning icon while anything syncs;
  - a chapter variant's plugin is the one in its own `sourceData`
    (`chapter_plugin()`), not the comic's details plugin.
* **Nothing stand-in while loading.** Until data is known a screen draws a
  skeleton (`LibrarySkeleton`, `MainContentSkeleton`, `LeftListSkeleton`), never
  an id, "Unknown", 0% or an "empty" text.
* **Sign-out only on refusal.** Drop the saved session only when the user signs
  out in Settings, or the website answers and refuses the token
  (`isWebsiteRefusal`), never because it couldn't be reached. Automatic sync
  waits for the start-up check of the session (`checkedToken`).
* **Settings** (`windows/SettingsWindow`, one component per tab; Plugins and
  About are tabs there). Device settings (language, background, library view, what
  the app opens on, when to sync
  and when to look for new chapters) are in `SettingsStore` (local storage); the default
  reading settings are `reading-preferences` (`useReadingDefaults`) and sync;
  a comic's own settings win over them.
* **Library view** (`libraryView`): `list` is the left column (a drawer on phones),
  `catalog` the full-window `LibraryCatalog`, at `/?library`. Move between it and a
  comic only through `useLibraryNavigation`, so Android's back stays right. What the app
  opens on (`openTo`) is decided in `main.tsx` (`startOnLibrary`) and `useOpeningComic`.
* **Covers in lists are the small ones** (`getSmallComicCoverUrl`, made once by
  `cover_thumbnail.rs`; `useKeepCovers` holds them in memory). Covers from plugins can
  be over 10 MB. In the catalog they stretch to
  the card, never cropped; on the comic's page the cover keeps its shape and sets the
  section's height.
* **What fails offline comes back by itself**, never only after a restart. `services/recovery`
  says when to try again (the connection returned, the app came to the front, or a timer while
  something is failed); use it through `LoadingImage` or `useRecoveryRetry`, not
  `navigator.onLine` alone. Never keep a failure or a finished request for the whole session.
  Page addresses can expire: `renewPage` asks the plugin for new ones. Queries use
  `networkMode: 'always'`, since the local API answers without internet.
* **New chapters** (`services/newChapters`, `NewChaptersBridge`): the library is
  checked one comic at a time; badges stay on the device (`new_chapters` in
  app_state) until the comic is opened.
* **License: GPL-3.0-or-later** (`LICENSE`). A new dependency must be
  GPL-compatible and gets a row in `THIRD-PARTY.md`. Contributors are credited
  in `CONTRIBUTORS.md` and keep their authorship in git.
* **Content policy** ([docs/POLICY.md](docs/POLICY.md)): no sources of
  unauthorized content, and no links to them, in code, docs, issues or tests.
  New sources belong in a plugin, not in the app.
* **Commits** end with the co-author line the session gives you. Ask the
  maintainer before pushing, tagging or releasing.

## Releases

Branches: `main` is what's released, `staging` holds the next release, and
`v2` is the legacy 2.0 app (kept, never merged). New work goes on a feature
branch from `staging` and merges into `staging`; betas
(`vX.Y.Z-beta.N`) are tagged on `staging`. A release merges `staging` into
`main` (or cherry-picks from it) and tags `vX.Y.Z` on `main`; then `main` is
merged back into `staging`. Delete feature branches once merged. Only the
maintainer merges into `main`, tags and pushes.

One version everywhere: `tools/version.sh set X.Y.Z` (`tools/version.sh`
checks the files agree). User-visible changes get a line in `CHANGELOG.md`: only what changed since the
last stable version, one short line each, no explanations; its
`## X.Y.Z` section becomes the release notes. A beta also needs its own `## X.Y.Z-beta.N` section,
with only what changed since the beta before it: those are its notes (`tools/release_notes.sh`). A `vX.Y.Z` tag is a stable
release, `vX.Y.Z-beta.N` a pre-release; `.github/workflows/release.yml` builds
every platform into a draft release, and the app offers updates from the
channel chosen in Settings → About (`betaUpdates`; until chosen, the one it came from). The maintainer chooses versions and publishes releases.
The website's sync check can carry `minimumAppVersion`: older apps show a notice that can't be dismissed.
After publishing, `release.yml` posts the notes to Discord: stable to #releases, betas to #beta-releases
(`tools/discord_release.sh`, `DRY_RUN=1` to see the post); `discord-release.yml` posts one again.
A development build (`cfg!(debug_assertions)`) is `X.Y.Z-dev`, is never told to update, and signs in as "<device> (dev)":
the website keeps one session per device name, so sharing it would sign the installed app out.
The app's Download button finds its system's installer by the file name
release.yml gives it (`installer_name` in `updates.rs`): change both together.
macOS and Windows builds aren't signed yet.
