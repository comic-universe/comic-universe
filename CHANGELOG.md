# Changelog

Each section is the release notes of that version (`.github/workflows/release.yml`): a stable one
lists what changed since the last stable version, a beta what changed since the beta before it.

## 3.1.0

- Added Settings → Downloads: progress, pause, resume, retry and remove.
- Chapters made offline now download in the background and continue after a restart.
- Added chapters as files from plugins (CBZ, CB7, CBT, PDF), from a link or a torrent, in the same reader.
- Added a Wi-Fi only or any connection choice for torrents on Android.
- Added plugin settings (API keys, logins), given on the plugin's page and kept on the device.
- Removing a comic also removes its downloads.
- On a computer, a click on the page shows or hides the reader's bars; moving the mouse no longer does.
- Includes 3.0.1: a plugin that changes address keeps everything, settings too.
- Includes 3.0.2: search opens in front of the library view, and the app menu is easier to read.
- Includes 3.0.3: Android's bars no longer cover the app, and reading progress that couldn't be saved is saved later.

## 3.1.0-beta.5

- On a computer, a click on the page shows or hides the reader's bars; moving the mouse no longer does.
- The reader's hidden bars no longer catch clicks.
- The reader's bars stay while a chapter loads, and when it fails.

## 3.1.0-beta.4

- Fixed Android's status and navigation bars covering lists, menus and dialogs.
- Fixed reading progress being lost when it couldn't be saved right away.
- The app menu closes after **Sync now**, as after its other options.

## 3.1.0-beta.3

- Fixed search and settings opening behind the library view.
- The app menu is easier to read.

## 3.1.0-beta.2

- A plugin that changes address keeps its comics, progress, downloads and settings.
- Added a notice when a version is too old to keep working with your account.

## 3.0.3

- Fixed Android's status and navigation bars covering lists, menus and dialogs.
- Fixed reading progress being lost when it couldn't be saved right away.
- The app menu closes after **Sync now**, as after its other options.

## 3.0.2

- Fixed search and settings opening behind the library view.
- The app menu is easier to read.

## 3.0.1

- A plugin that changes address keeps its comics, progress and downloads.
- Added a notice when a version is too old to keep working with your account.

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
