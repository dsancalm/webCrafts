<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
  <img src=".github/assets/banner-light.svg" alt="Banner de webCrafts: apps creativas y de oficina que funcionan en el navegador" width="100%">
</picture>

# webCrafts

[English](README.md) · **Español**

webCrafts es una web estática que reúne apps creativas y de oficina de código abierto que funcionan en el navegador, sin servidor.

[![Despliegue](https://github.com/dsancalm/webCrafts/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/dsancalm/webCrafts/actions/workflows/pages.yml)
[![Actualización diaria](https://github.com/dsancalm/webCrafts/actions/workflows/update.yml/badge.svg?branch=main)](https://github.com/dsancalm/webCrafts/actions/workflows/update.yml)
[![Versión](https://img.shields.io/github/v/release/dsancalm/webCrafts?include_prereleases&label=versi%C3%B3n)](https://github.com/dsancalm/webCrafts/releases)
[![Licencia](https://img.shields.io/github/license/dsancalm/webCrafts?label=licencia)](LICENSE)

**Web: <https://dsancalm.github.io/webCrafts/>**

## Descripción

El panel de webCrafts da acceso a las versiones web de apps de código abierto que sustituyen a programas creativos y de
oficina, como PhotoCraft, VectorCraft, WordCraft, GridCraft, FilmCraft, CADCraft, NoteCraft o TextureCraft. La web se
despliega de forma gratuita en GitHub Pages.

Cada app es el zip web oficial de una release de su repositorio en GitHub, la que indica `versions.lock.json`, con los
ajustes necesarios para que funcione desde una subcarpeta de GitHub Pages. Sobre esa base, webCrafts:

* Comprueba a diario si hay releases nuevas y solo instala las que superan las pruebas.
* Guarda en el navegador copias del trabajo sin guardar de WordCraft, GridCraft, DeckCraft, CADCraft y FigCraft.
* Permite volver a abrir los archivos recientes en las apps que se indican en
  [Borradores y archivos recientes](docs/borradores-y-recientes.md).
* Permite borrar desde el panel los datos que las apps dejan en el navegador (service workers, caché y cookies).

La idea procede de [playground.daijro.dev](https://playground.daijro.dev/)
([daijro/openplayground](https://github.com/daijro/openplayground)), aunque webCrafts está desarrollado desde cero.

## Instalación

Para usar las apps no es necesario instalar nada: basta con abrir la web.

### Copia propia en GitHub Pages

1. Hacer un fork del repositorio.
2. Activar los workflows en la pestaña Actions.
3. Elegir «GitHub Actions» en Settings › Pages › Source.
4. Lanzar el workflow `Build and deploy to GitHub Pages`.
5. Para recibir las actualizaciones de las apps, permitir que los workflows abran PR. En
   [Actualización de las apps](docs/actualizacion-de-apps.md) se indican el ajuste y cómo fusionar el PR diario.

### Copia propia en otro servidor

Cada release incluye la web ya construida en el archivo `webcrafts.tar`. Para servirla, se debe descomprimir en una
carpeta vacía de cualquier servidor de archivos estáticos, con HTTPS o en `localhost`. Sin una de esas dos condiciones
el navegador no permite usar service workers y algunas apps no cargan.

### Entorno local

Para trabajar en local se necesita Node.js 20.19, 22.12 o superior y `unzip`:

```sh
git clone https://github.com/dsancalm/webCrafts.git
cd webCrafts
npm ci
```

## Uso

Los siguientes comandos construyen la web en `dist/` con dos apps y la sirven en <http://localhost:8080/webCrafts/>:

```sh
npm run build -- --only wordcraft,gridcraft
npm run serve
```

Sin `--only` se descargan todas las apps, que ocupan casi 1 GB. El resto de comandos se describe en
[`docs/comandos.md`](docs/comandos.md).

## Documentación

* [Comandos](docs/comandos.md): construcción, pruebas y mantenimiento en local.
* [Actualización de las apps](docs/actualizacion-de-apps.md): comprobación diaria y cómo fijar una versión.
* [Límite de tamaño](docs/limite-de-tamano.md): qué hace la construcción cuando la web supera 1 GB.
* [Borradores y archivos recientes](docs/borradores-y-recientes.md): qué se guarda en el navegador y durante cuánto tiempo.
* [Versiones](docs/versiones.md): cómo se numeran y se publican las releases.

## Ayuda

Los errores y las dudas se pueden comunicar en las [issues del repositorio](https://github.com/dsancalm/webCrafts/issues).

## Contribuir

El proyecto no acepta contribuciones externas.

## Licencia

El código de este repositorio (scripts, panel, workflows y tests) se distribuye con [licencia MIT](LICENSE).

Cada app pertenece a su proyecto y mantiene su licencia (MIT/Apache-2.0, Apache-2.0 o GPL-3.0). El panel enlaza al
código de cada una, y [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) recoge su versión, su licencia y sus avisos.

Los iconos de `icons/` proceden de los repositorios de las apps y mantienen la licencia de su proyecto, no la MIT de
este repositorio. Los de SolidCraft y NoteCraft son la excepción, ya que se dibujaron para webCrafts. El origen de cada
uno figura en [`icons/SOURCES.md`](icons/SOURCES.md).

La tipografía del panel y del banner es [Bricolage Grotesque](https://github.com/ateliertriay/bricolage), con licencia
[SIL OFL 1.1](site/fonts/OFL.txt).

webCrafts no tiene relación con Adobe, Microsoft, Autodesk, Avid, Image-Line ni Figma. Los nombres de sus productos son
marcas registradas de sus propietarios y solo se mencionan para indicar a qué programa sustituye cada proyecto.
