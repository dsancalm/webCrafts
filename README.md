<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
  <img src=".github/assets/banner-light.svg" alt="webCrafts banner, in Spanish: creative and office apps that run in the browser" width="100%">
</picture>

# webCrafts

**English** · [Español](README.es.md)

webCrafts is a static site that brings together open-source creative and office apps that run in the browser, with no server.

[![Deploy](https://github.com/dsancalm/webCrafts/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/dsancalm/webCrafts/actions/workflows/pages.yml)
[![Daily update](https://github.com/dsancalm/webCrafts/actions/workflows/update.yml/badge.svg?branch=main)](https://github.com/dsancalm/webCrafts/actions/workflows/update.yml)
[![Version](https://img.shields.io/github/v/release/dsancalm/webCrafts?include_prereleases&label=version)](https://github.com/dsancalm/webCrafts/releases)
[![License](https://img.shields.io/github/license/dsancalm/webCrafts?label=license)](LICENSE)

**Website: <https://dsancalm.github.io/webCrafts/>**

## Overview

The webCrafts dashboard gives access to the web versions of open-source apps that replace creative and office software,
such as PhotoCraft, VectorCraft, WordCraft, GridCraft, FilmCraft, CADCraft, NoteCraft and TextureCraft. The site is
deployed on GitHub Pages at no cost.

Each app is the official web zip of a release from its GitHub repository, the one named in `versions.lock.json`, with
the changes it needs to run from a subfolder of GitHub Pages. On top of that, webCrafts:

* Checks for new releases every day and only installs the ones that pass the tests.
* Keeps copies of unsaved work in the browser for WordCraft, GridCraft, DeckCraft, CADCraft and FigCraft.
* Lets users reopen recent files in the apps listed in
  [Drafts and recent files](docs/borradores-y-recientes.md).
* Lets users delete, from the dashboard, the data the apps leave in the browser (service workers, cache and cookies).

The idea comes from [playground.daijro.dev](https://playground.daijro.dev/)
([daijro/openplayground](https://github.com/daijro/openplayground)), although webCrafts is written from scratch.

## Installation

The apps need no installation: open the website to use them.

### Your own copy on GitHub Pages

1. Fork the repository.
2. Enable the workflows in the Actions tab.
3. Choose "GitHub Actions" in Settings › Pages › Source.
4. Run the `Build and deploy to GitHub Pages` workflow.
5. To receive app updates, allow the workflows to open pull requests. [App updates](docs/actualizacion-de-apps.md)
   (in Spanish) names the setting and explains how to merge the daily one.

### Your own copy on another server

Each release includes the built site in the file `webcrafts.tar`. To serve it, extract it into an empty folder of any
static file server, over HTTPS or on `localhost`. Without one of those two conditions the browser doesn't allow service
workers and some apps don't load.

### Local environment

Working locally requires Node.js 20.19, 22.12 or later and `unzip`:

```sh
git clone https://github.com/dsancalm/webCrafts.git
cd webCrafts
npm ci
```

## Usage

The following commands build the site in `dist/` with two apps and serve it at <http://localhost:8080/webCrafts/>:

```sh
npm run build -- --only wordcraft,gridcraft
npm run serve
```

Without `--only`, the build downloads every app, which takes up almost 1 GB. The other commands are described in
[`docs/comandos.md`](docs/comandos.md).

## Documentation

The documentation is in Spanish.

* [Commands](docs/comandos.md): building, testing and maintaining the site locally.
* [App updates](docs/actualizacion-de-apps.md): the daily check and how to pin a version.
* [Size limit](docs/limite-de-tamano.md): what the build does when the site goes over 1 GB.
* [Drafts and recent files](docs/borradores-y-recientes.md): what is kept in the browser and for how long.
* [Versions](docs/versiones.md): how releases are numbered and published.

## Help

Report problems and ask questions in the [repository's issues](https://github.com/dsancalm/webCrafts/issues).

## Contributing

The project doesn't accept external contributions.

## License

The code in this repository (scripts, dashboard, workflows and tests) is distributed under the [MIT license](LICENSE).

Each app belongs to its project and keeps its own license (MIT/Apache-2.0, Apache-2.0 or GPL-3.0). The dashboard links
to the code of each one, and [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) lists its version, license and notices.

The icons in `icons/` come from the apps' repositories and keep the license of their project, not this repository's MIT
license. SolidCraft's and NoteCraft's are the exception, because they were drawn for webCrafts. The source of each icon
is listed in [`icons/SOURCES.md`](icons/SOURCES.md).

The typeface of the dashboard and the banner is [Bricolage Grotesque](https://github.com/ateliertriay/bricolage), under
the [SIL OFL 1.1](site/fonts/OFL.txt) license.

webCrafts is not affiliated with Adobe, Microsoft, Autodesk, Avid, Image-Line or Figma. The names of their products are
registered trademarks of their owners and are only mentioned to say which program each project replaces.
