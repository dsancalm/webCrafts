<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
  <img src=".github/assets/banner-light.svg" alt="webCrafts banner, in Spanish: creative and office apps that run in the browser" width="100%">
</picture>

# webCrafts

[Español](README.md)

A suite of open-source creative and office apps that run in the browser, with no server.

[![Deploy](https://github.com/dsancalm/webCrafts/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/dsancalm/webCrafts/actions/workflows/pages.yml)
[![Daily update](https://github.com/dsancalm/webCrafts/actions/workflows/update.yml/badge.svg?branch=main)](https://github.com/dsancalm/webCrafts/actions/workflows/update.yml)
[![Version](https://img.shields.io/github/v/release/dsancalm/webCrafts?include_prereleases&label=version)](https://github.com/dsancalm/webCrafts/releases)
[![License](https://img.shields.io/github/license/dsancalm/webCrafts?label=license)](LICENSE)

**Website: <https://dsancalm.github.io/webCrafts/>**

## What it does

webCrafts brings together, in one dashboard, the web versions of open-source apps that replace creative and office
programs: PhotoCraft, VectorCraft, WordCraft, GridCraft, FilmCraft, CADCraft, NoteCraft, TextureCraft and a few more. It
is a static website, deployed for free on GitHub Pages.

* The apps open from the browser, with nothing to install.
* Each app is the official web zip of a release from its GitHub repository, with only the changes it needs to run from a
  subfolder of GitHub Pages. `versions.lock.json` says which release.
* New versions are looked for every day and tested in Chrome before they are proposed.
* WordCraft, GridCraft, DeckCraft, CADCraft and FigCraft keep drafts in the browser, and several apps list recent files.
  The rest is explained in [Borradores y archivos recientes](docs/borradores-y-recientes.md) (in Spanish).

The idea comes from [playground.daijro.dev](https://playground.daijro.dev/)
([daijro/openplayground](https://github.com/daijro/openplayground)), but the code is written from scratch.

## Requirements and installation

To use the apps, open the [website](https://dsancalm.github.io/webCrafts/). A browser with hardware acceleration (WebGPU
or WebGL 2) is recommended.

To work on the code you need `unzip` and Node.js 22.12 or later (Node.js 20 also works, from 20.19). These commands
download and install the project:

```sh
git clone https://github.com/dsancalm/webCrafts.git
cd webCrafts
npm ci
```

To publish your own copy, see [Publicar una copia propia](docs/copia-propia.md) (in Spanish).

## Usage

This example builds the site with two apps and serves it at <http://localhost:8080/webCrafts/>:

```sh
npm run build -- --only wordcraft,gridcraft
npm run serve
```

Without `--only` it downloads every app, which takes almost 1 GB. The other commands are in
[Comandos](docs/comandos.md) (in Spanish).

## Documentation

The documentation is in the [`docs/`](docs/README.md) folder, in Spanish: the commands, how to publish your own copy,
maintenance, and how the updates, the drafts, the versions and the size limit work.

## Help

Bugs and questions go in the repository's [issues](https://github.com/dsancalm/webCrafts/issues), security problems
included. If the bug is in an app and not in this website, it is better to report it in that app's repository, linked
from the dashboard.

## Contributing

The project does not accept external code contributions. Suggestions are welcome in the
[issues](https://github.com/dsancalm/webCrafts/issues).

## License

The code in this repository (scripts, dashboard, workflows and tests) is released under the [MIT license](LICENSE).

Each app belongs to its project and keeps its license (MIT/Apache-2.0, Apache-2.0 or GPL-3.0). The dashboard links to the
code of each one, and [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) has its version, its license and its notices.
The icons in `icons/` come from the apps' repositories and keep their project's license, except SolidCraft's and
NoteCraft's, which are webCrafts' own. Their sources are in [`icons/SOURCES.md`](icons/SOURCES.md).

The typeface of the dashboard and the banner is [Bricolage Grotesque](https://github.com/ateliertriay/bricolage), under
the [SIL OFL 1.1](site/fonts/OFL.txt) license.

This website is not affiliated with Adobe, Microsoft, Autodesk, Avid, Image-Line or Figma. The names of their products
are registered trademarks of their owners and only appear to say which program each project replaces.
