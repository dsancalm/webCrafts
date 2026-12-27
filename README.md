<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
  <img src=".github/assets/banner-light.svg" alt="Banner de webCrafts: apps creativas y de oficina que funcionan en el navegador" width="100%">
</picture>

# webCrafts

[English](README.en.md)

Suite de apps creativas y de oficina de código abierto que funcionan en el navegador, sin servidor.

[![Despliegue](https://github.com/dsancalm/webCrafts/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/dsancalm/webCrafts/actions/workflows/pages.yml)
[![Actualización diaria](https://github.com/dsancalm/webCrafts/actions/workflows/update.yml/badge.svg?branch=main)](https://github.com/dsancalm/webCrafts/actions/workflows/update.yml)
[![Versión](https://img.shields.io/github/v/release/dsancalm/webCrafts?include_prereleases&label=versi%C3%B3n)](https://github.com/dsancalm/webCrafts/releases)
[![Licencia](https://img.shields.io/github/license/dsancalm/webCrafts?label=licencia)](LICENSE)

**Web: <https://dsancalm.github.io/webCrafts/>**

## Qué resuelve

webCrafts reúne en un panel las versiones web de apps de código abierto que sustituyen a programas creativos y de
oficina: PhotoCraft, VectorCraft, WordCraft, GridCraft, FilmCraft, CADCraft, NoteCraft, TextureCraft y alguna más. Es
una web estática que se despliega gratis en GitHub Pages.

* Las apps se abren desde el navegador, sin instalar nada.
* Cada app es el zip web oficial de una release de su repositorio en GitHub, con los ajustes justos para que funcione
  desde una subcarpeta de GitHub Pages. La release la marca `versions.lock.json`.
* Todos los días se buscan versiones nuevas y se prueban en Chrome antes de proponerlas.
* WordCraft, GridCraft, DeckCraft, CADCraft y FigCraft guardan borradores en el navegador, y varias apps muestran los
  archivos recientes. El resto se explica en [Borradores y archivos recientes](docs/borradores-y-recientes.md).

La idea sale de [playground.daijro.dev](https://playground.daijro.dev/)
([daijro/openplayground](https://github.com/daijro/openplayground)), pero el código está hecho desde cero.

## Requisitos e instalación

Para usar las apps basta con abrir la [web](https://dsancalm.github.io/webCrafts/). Se recomienda un navegador con
aceleración por hardware (WebGPU o WebGL 2).

Para trabajar con el código hacen falta `unzip` y Node.js 22.12 o superior (también sirve la rama 20, desde la 20.19).
El proyecto se descarga e instala mediante los siguientes comandos:

```sh
git clone https://github.com/dsancalm/webCrafts.git
cd webCrafts
npm ci
```

Para publicar una copia propia, consulta [Publicar una copia propia](docs/copia-propia.md).

## Uso

El siguiente ejemplo genera la web con dos apps y la sirve en <http://localhost:8080/webCrafts/>:

```sh
npm run build -- --only wordcraft,gridcraft
npm run serve
```

Sin `--only` se descargan todas las apps, que ocupan casi 1 GB. El resto de comandos está en
[Comandos](docs/comandos.md).

## Documentación

La documentación está en la carpeta [`docs/`](docs/README.md): los comandos, cómo publicar una copia propia, el
mantenimiento y cómo funcionan las actualizaciones, los borradores, las versiones y el límite de tamaño.

## Ayuda

Los errores y las dudas se tratan en las [issues](https://github.com/dsancalm/webCrafts/issues) del repositorio, también
los problemas de seguridad. Si el error es de una app y no de esta web, es mejor avisar en el repositorio de esa app,
que está enlazado en el panel.

## Contribuir

El proyecto no acepta contribuciones de código externas. Las propuestas se pueden dejar en las
[issues](https://github.com/dsancalm/webCrafts/issues).

## Licencia

El código de este repositorio (scripts, panel, workflows y tests) se distribuye con [licencia MIT](LICENSE).

Cada app es de su proyecto y mantiene su licencia (MIT/Apache-2.0, Apache-2.0 o GPL-3.0). El panel enlaza al código de
cada una, y [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) recoge su versión, su licencia y sus avisos. Los iconos de
`icons/` vienen de los repositorios de las apps y mantienen la licencia de su proyecto, salvo los de SolidCraft y
NoteCraft, que son propios de webCrafts. Su origen está en [`icons/SOURCES.md`](icons/SOURCES.md).

La letra del panel y del banner es [Bricolage Grotesque](https://github.com/ateliertriay/bricolage), con licencia
[SIL OFL 1.1](site/fonts/OFL.txt).

Esta web no tiene relación con Adobe, Microsoft, Autodesk, Avid, Image-Line ni Figma. Los nombres de sus productos son
marcas registradas de sus dueños y solo aparecen para indicar a qué programa sustituye cada proyecto.
