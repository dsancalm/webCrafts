<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
  <img src=".github/assets/banner-light.svg" alt="Banner de webCrafts: apps creativas y de oficina que funcionan en el navegador" width="100%">
</picture>

# webCrafts

Suite de apps creativas y de oficina de código abierto que funcionan en el navegador, sin servidor.

[![Despliegue](https://github.com/dsancalm/webCrafts/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/dsancalm/webCrafts/actions/workflows/pages.yml)
[![Actualización diaria](https://github.com/dsancalm/webCrafts/actions/workflows/update.yml/badge.svg?branch=main)](https://github.com/dsancalm/webCrafts/actions/workflows/update.yml)
[![Versión](https://img.shields.io/github/v/release/dsancalm/webCrafts?include_prereleases&label=versi%C3%B3n)](https://github.com/dsancalm/webCrafts/releases)
[![Licencia](https://img.shields.io/github/license/dsancalm/webCrafts?label=licencia)](LICENSE)

**Web: <https://dsancalm.github.io/webCrafts/>**

Es una web estática que se despliega gratis en GitHub Pages y junta en un panel las versiones web de apps de
código abierto que sustituyen a programas creativos y de oficina: PhotoCraft, VectorCraft, WordCraft,
GridCraft, FilmCraft, CADCraft, NoteCraft, TextureCraft y alguna más. La idea sale de
[playground.daijro.dev](https://playground.daijro.dev/) ([daijro/openplayground](https://github.com/daijro/openplayground)),
pero está hecha desde cero y no tiene servidor. Cada app es el zip web oficial de una release de su
repositorio en GitHub, la que marca `versions.lock.json`, con los ajustes justos para que funcione desde una
subcarpeta de GitHub Pages.

## Instalación

Para usar las apps no hay que instalar nada: abre la web. Para tener tu propia copia, haz un fork, activa los workflows
en la pestaña Actions, elige «GitHub Actions» en Settings › Pages › Source y lanza `Build and deploy to GitHub Pages`.

Para trabajar en local hacen falta Node.js 20.11 o superior y `unzip`:

```sh
git clone https://github.com/dsancalm/webCrafts.git
cd webCrafts
npm ci
```

## Uso

| Comando | Qué hace |
|---|---|
| `npm run build -- --only wordcraft,gridcraft` | Genera la web en `dist/` solo con esas apps. Sin `--only` las baja todas, casi 1 GB |
| `npm run serve` | Sirve `dist/` en <http://localhost:8080/webCrafts/> |
| `npm run list` | Dice qué release de cada app se instalaría |
| `npm test` | Tests unitarios (necesitan `zip`) |
| `npm run test:browser` | Tests en Chrome |
| `npm run smoke` | Abre en Chrome cada app de `dist/` y comprueba que carga |
| `node scripts/update.mjs` | Pone en `versions.lock.json` la última release de cada app, también la de una recién añadida a `apps.json` |
| `node scripts/notices.mjs` | Regenera `THIRD-PARTY-NOTICES.md` tras cambiar `apps.json` o `versions.lock.json` |

GitHub limita a 60 por hora las consultas sin identificar. Si te quedas sin ellas, pon un token en `GITHUB_TOKEN`.

## Actualización de las apps

Todos los días el workflow `update.yml` busca releases nuevas, comprueba que su licencia es de las que aceptamos y las
prueba en un build temporal y en Chrome. Solo si pasan actualiza `versions.lock.json` y `THIRD-PARTY-NOTICES.md` y
despliega. Si una release falla, esa app se queda en la versión que tenía, las demás siguen y el resumen de la ejecución
dice por qué. Para quedarte en una versión concreta de una app, pon `"pin": "v1.2.3"` en su
entrada de `apps.json`. La prueba en Chrome del despliegue (`smoke.mjs`) sigue ahí como última red: si una
app falla, sale en el resumen y en las capturas, pero no frena el despliegue de las demás.

## Límite de tamaño

GitHub Pages admite sitios de 1 GB como mucho y las apps juntas pesan más. Cuando la web no cabe, el build empaqueta
apps: guarda sus archivos grandes comprimidos con gzip (`archivo.gz`) y un service worker en la carpeta de la
app se los da al navegador ya descomprimidos. La primera vez que abres una app empaquetada, la página se
recarga una vez para que el service worker tome el control. Si ni empaquetándolas todas cabe la web, la más grande
de las que tienen copia alojada (`external`) pasa a ser un enlace a esa copia, y si ninguna la tiene, se deja
fuera la más grande. Después solo se empaquetan las apps que hagan falta para caber. Una app con service
worker propio no se puede empaquetar, y en un navegador sin service workers (algunos modos privados) las
apps empaquetadas no cargan.

## Borradores y archivos recientes

En la web, WordCraft, GridCraft, DeckCraft, CADCraft y FigCraft no tienen autoguardado. Para no perder
trabajo si se cierra el navegador de golpe, `site/drafts.js` (`"drafts": true` en `apps.json`) los pone en su modo
anfitrión y guarda una copia del documento en el navegador (IndexedDB) mientras haya cambios sin guardar: a los 2
segundos de dejar de escribir, y cada 10 como mucho si no paras. Lo escrito después de la última copia se pierde. Al
volver a abrir la app, un aviso ofrece recuperar las copias o descartarlas. La copia se borra al guardar el
documento, al cerrarlo sin guardar o a los 30 días. Si tienes varios abiertos en la misma pestaña, solo se copia el que
tienes delante, y la copia se queda mientras alguno siga sin guardar. GridCraft espera a que termines la celda o el
cuadro de texto que estés escribiendo. CADCraft recupera el dibujo como DXF aunque fuera un DWG,
sin lo que ese formato no admite.

Los borradores de documentos con contraseña no se guardan. En GridCraft eso solo se detecta en `.xlsx` y `.xlsm`: la copia
de un `.xls` o `.xlsb` con contraseña se guarda sin ella.

La lista Recientes de WordCraft guarda solo los nombres, y en la web no puede leer los archivos de tu equipo.
Por eso `site/drafts.js` guarda también en el navegador cada archivo que abres o guardas, y al pulsarlo en
Recientes lo abre tal como lo guardaste la última vez. Los que llevan contraseña se guardan cifrados y la piden al
abrirlos. Si el documento tiene cambios sin guardar de otra visita, antes ofrece recuperarlos. Dos archivos con el mismo
nombre comparten copia: queda el último. Si cambias el archivo con otro programa, ábrelo desde Archivo › Abrir, porque la
copia no se entera. Si lo renombras en WordCraft, guárdalo después para que se abra con el nombre nuevo. Al quitar un
documento de Recientes, su copia se borra en la primera visita pasado un día desde que se guardó.

Las otras apps no tienen lista de recientes en la web. En GridCraft, DeckCraft, CADCraft y FigCraft, y también en
VectorCraft, PhotoCraft, DesignCraft, PdfCraft, SoundCraft, TextureCraft, MaterialCraft y Lemon Studio
(`"recents": true`), al pulsar Abrir sale antes una lista con los archivos que abriste o guardaste ahí, y un botón para
buscar en el equipo. De cada app se guardan sus 20 últimos documentos y otros 20 archivos de otros tipos. No se guardan
las carpetas ni más de 20 archivos abiertos de golpe.

VectorCraft no tiene borradores nuestros porque ya guarda sus propias copias cada 2 minutos, y las ofrece si
vuelves cuando han pasado unos 6 minutos desde el cierre. PhotoCraft, DesignCraft,
PdfCraft, SoundCraft, TextureCraft, MaterialCraft y Lemon Studio tampoco los tienen, porque no dan una copia del documento sin guardarlo.
LightCraft, LightCraft Classic, FilmCraft, EffectCraft y FireCraft ya guardan su trabajo en el navegador
ellas solas. NoteCraft se queda fuera: no pide los archivos al navegador de una forma que podamos guardar.

Hay que saber tres cosas. En modo anfitrión, Guardar siempre descarga el archivo: en Chrome y Edge no sale
el diálogo del navegador para elegir dónde guardarlo. Las copias son del dominio entero (`<usuario>.github.io`),
así que cualquier app de esta web, o cualquier otra web de GitHub Pages de la misma cuenta, podría leerlas, y el
botón «Borrar datos» del panel no las borra. Y Safari borra estos datos si pasas 7 días sin entrar en la web.

## Versiones

La versión es la de webCrafts, no la de las apps, y sale de los títulos de los PR desde la última release: `feat:` sube
el segundo número, `fix:` el tercero y una exclamación antes de los dos puntos (`feat!:`), el primero. Los demás
cambios y las actualizaciones diarias de las apps no sacan versión por sí solos: esperan al siguiente `feat` o `fix` y
salen en sus notas. Al fusionar con squash, comprueba que GitHub propone el título del PR: si el PR tiene un solo commit,
pone el del commit.

Tras cada despliegue con algún `feat` o `fix` nuevo, `pages.yml` publica una pre-release con su etiqueta, sus notas, la
web ya construida (`webcrafts.tar`) y la lista de apps que lleva (`versions.json`). Las notas cuentan lo que cambia
desde la release anterior, sea pre-release o final. Si alguna app no se instala o falla la prueba en Chrome no se
publica nada, y esos cambios salen en la siguiente. Pasar una pre-release a final es a mano: se edita en GitHub y se
marca como la última.

Para servir una release desde otro sitio, descomprime `webcrafts.tar` en una carpeta vacía y ponla en cualquier servidor
de archivos estáticos, con HTTPS o en `localhost`: sin eso el navegador no deja usar service workers y hay apps que no cargan.

## Licencia

El código de este repositorio (scripts, panel, workflows y tests) va con [licencia MIT](LICENSE).

## Créditos y marcas

Cada app es de su proyecto y va con su licencia (MIT/Apache-2.0, Apache-2.0 o GPL-3.0). El panel enlaza al código de
cada una, y [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) recoge su versión, su licencia y sus avisos. Los iconos de
`icons/` vienen de sus repositorios y mantienen la licencia de su proyecto, no la MIT de este repositorio, salvo los de
SolidCraft y NoteCraft, que son nuestros: mira [`icons/SOURCES.md`](icons/SOURCES.md).

La letra del panel y del banner es [Bricolage Grotesque](https://github.com/ateliertriay/bricolage), con licencia
[SIL OFL 1.1](site/fonts/OFL.txt).

Esta web no tiene nada que ver con Adobe, Microsoft, Autodesk, Avid, Image-Line ni Figma. Los nombres de sus productos son marcas registradas de sus dueños y solo aparecen para decir a qué
programa sustituye cada proyecto.
