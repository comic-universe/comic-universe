# Changelog

Each `## X.Y.Z` section is the release notes of that version (`.github/workflows/release.yml`).

## 3.1.0

- **Downloads you can follow**: making chapters offline now runs in the background, with progress, pause, resume and retries in Settings → Downloads. It goes on where it stopped after closing the app, and chapters you already have offline keep working.
- **Chapters as files**: plugins can now give a chapter as a CBZ, CB7, CBT or PDF, from a link (debrid services included) or a torrent. It opens in the same reader, while it downloads when the file allows it, and you can keep it for reading offline. Torrents stop sharing when they finish, and on Android you choose whether they use only Wi-Fi or any connection.
- **Plugin settings**: a plugin that needs an API key or a login asks for it on its own page, and its "Add to Comic Universe" link brings it to the app. The app shows it comes with settings before adding the plugin, keeps them on this device only (they never sync and never reach the Comic Universe website) and sends them only to that plugin. On another device the plugin shows **Needs setup** with a button to its page; Settings → Plugins can change or forget them.

## 3.0.0

Comic Universe 3.0 is a new app, rebuilt from scratch: smaller, faster, and on Android too.

- **Windows, macOS, Linux and Android** from one app, signed in with your free Comic Universe account.
- **Sync**: your plugins, your library, your reading progress and how you read each comic (mode, direction, double page, chapter language) follow you to every device signed in to your account, as does search's plugin filter. Comics come back on another device through their plugins, chapters you read or mark unread follow, and comics from plugins that stay on one device stay there. The app catches up with your account when it opens, before showing the library, and your place is sent as you change chapters or close the reader. The menu shows when a sync runs and has **Sync now**.
- **Settings** in one window: language and background (your own images too), how comics open by default (each comic can still have its own), when to look for new chapters, when to sync (when the app opens, as you read, every few minutes), your account and your plugins.
- **Library** as a list beside the comic or as a catalog of covers on the whole window, and you choose what the app opens on: the catalog, the comic you read last, or the first on the list.
- **New chapters** are looked for on their own, and a badge in the library marks the comics that got some until you open them.
- **Plugins** connect the app to sources. AniList comes built in for comic and manga information; other plugins are added from a link on their page, after the app shows what the plugin is and asks you to confirm. Removing a plugin also removes the comics that come from it, and the app lists them first.
- **Search** across all your plugins at once, with filters that are remembered between searches.
- **Reader** with page and vertical (webtoon) modes, left-to-right or right-to-left, double pages on wide screens, pull to go to the next chapter, and accurate progress on long strips.
- **Touch friendly**: larger controls, the Android back button and gesture leave the reader, and pages stay clear of the system bars.
- **Update notices**: the app tells you when a new version is out and downloads the right file for your system. You choose in Settings → About whether that includes beta versions.
- **Recovers from a lost connection**: pages, covers and chapters that didn't load come back on their own when the connection does, and a page that failed has a **Try again** button.
- **Stays signed in** when the website can't be reached, for example offline.
- **License:** Comic Universe is now GPL-3.0-or-later (2.x stays MIT). The name and logo are covered by the [content policy](docs/POLICY.md).

Coming from Comic Universe 2? 3.0 is a separate app with its own library: your v2 data is left untouched, and v2 is no longer updated.
