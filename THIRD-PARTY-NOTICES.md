# Third-party notices

VT Book Library's own source code is licensed under the GNU General Public License,
version 2 or (at your option) any later version. See [LICENSE](LICENSE).

## Included in this repository

| Component | Location | Licence |
|---|---|---|
| DjVu.js library (from `djvujs-dist` 0.5.4), with code derived from DjVuLibre and Java DjVu | `apps/desktop/src/vendor/djvujs` | GNU GPL v2 (see `LICENSE.md` and `GNU_GPL_v2` there) |

## Fetched by the package managers (not included here)

The main JavaScript libraries are React (MIT), PDF.js (Apache-2.0), EPUB.js (BSD-2-Clause),
Lucide (ISC), Zustand (MIT), @lingo-reader/mobi-parser (MIT) and the Tauri API (MIT or Apache-2.0).
Rust crates are listed in `Cargo.lock`; each carries its own licence.

## Before distributing a built application

A build combines DjVu.js (GPL v2) with Apache-2.0 components such as PDF.js. The Free Software
Foundation considers Apache-2.0 compatible with GPL version 3 but not with version 2, and the
DjVu.js notice names version 2 without saying "or later". Before you publish installers, either
get that permission from the DjVu.js author or remove DjVu support from the build. This repository
publishes source code only.
