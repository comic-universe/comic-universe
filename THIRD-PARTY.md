# Third-party software

Comic Universe is licensed under the GNU General Public License, version 3 or
(at your option) any later version: see [LICENSE](LICENSE). Its builds include
the following projects, under their own licenses.

| Project | Used for | License |
|---|---|---|
| [Tauri](https://tauri.app) and its plugins (deep link, opener) | the app's window, the Android app, links and installers | MIT or Apache-2.0 |
| [SQLite](https://sqlite.org), built in through [rusqlite](https://github.com/rusqlite/rusqlite) | the app's library database | public domain (SQLite); MIT (rusqlite) |
| [axum](https://github.com/tokio-rs/axum), [tokio](https://tokio.rs), [tower-http](https://github.com/tower-rs/tower-http) | the app's local REST API | MIT |
| [sea-query](https://github.com/SeaQL/sea-query) | building database queries | MIT or Apache-2.0 |
| [ureq](https://github.com/algesten/ureq) with [rustls](https://github.com/rustls/rustls) | update checks | MIT or Apache-2.0 |
| [zip](https://github.com/zip-rs/zip2) | chapters in CBZ files, and those kept for offline reading | MIT |
| [librqbit](https://github.com/ikatson/rqbit) | chapters from torrents | Apache-2.0 |
| [sevenz-rust2](https://github.com/hasenbanck/sevenz-rust), [tar](https://github.com/composefs/tar-rs) | chapters in CB7 and CBT files | Apache-2.0; MIT or Apache-2.0 |
| [hayro](https://github.com/LaurenzV/hayro) | chapters in PDF files | MIT or Apache-2.0 |
| [jni](https://github.com/jni-rs/jni-rs), [ndk-context](https://github.com/rust-windowing/android-ndk-rs) | knowing whether Android is on a metered connection | MIT or Apache-2.0 |
| [utoipa](https://github.com/juhaku/utoipa) and Swagger UI | the local API's documentation | MIT or Apache-2.0 |
| [image](https://github.com/image-rs/image) | small copies of covers for the library | MIT or Apache-2.0 |
| Other Rust crates (serde, uuid, semver, mime_guess and their dependencies) | | mostly MIT and/or Apache-2.0; a few MPL-2.0 (cssparser, selectors) and Unicode-3.0 (see `src-tauri/Cargo.lock`) |
| [React](https://react.dev), [React Router](https://reactrouter.com) | the interface | MIT |
| [TanStack Query](https://tanstack.com/query) and [Table](https://tanstack.com/table), [Zustand](https://github.com/pmndrs/zustand) | data and state | MIT |
| [i18next](https://www.i18next.com), [react-i18next](https://react.i18next.com) | translations | MIT |
| [Radix UI](https://www.radix-ui.com), [shadcn/ui](https://ui.shadcn.com), [Tailwind CSS](https://tailwindcss.com), [sonner](https://sonner.emilkowal.ski), [Embla Carousel](https://www.embla-carousel.com) | interface components and styling | MIT |
| [Lucide](https://lucide.dev) | icons | ISC |
| [@pablovsouza/react-window-manager](https://www.npmjs.com/package/@pablovsouza/react-window-manager) | in-app windows | MIT |
| [Roboto](https://fonts.google.com/specimen/Roboto) and [Bangers](https://fonts.google.com/specimen/Bangers), through Fontsource | fonts | SIL Open Font License 1.1 |
| Other npm packages | | mostly MIT (see `package-lock.json`) |

The app contains no comics: what it shows comes from the plugins each person
adds. AniList data is provided by [AniList](https://anilist.co) under its own
terms.
