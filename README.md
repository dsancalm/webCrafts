# webCrafts

Un sitio estático, desplegable gratis en **GitHub Pages**, que reúne en un panel las versiones web de
aplicaciones de código abierto que sustituyen a programas creativos y de oficina (PhotoCraft, VectorCraft,
WordCraft, GridCraft, FilmCraft, SolidCraft, NoteCraft, MailCraft, TextureCraft, Paint.RS…). Inspirado en
[playground.daijro.dev](https://playground.daijro.dev/) ([daijro/openplayground](https://github.com/daijro/openplayground)),
pero escrito desde cero y sin servidor: cada app es el zip web oficial de una release de su repositorio en
GitHub (la que fija `versions.lock.json`), con los mínimos ajustes para servirlo desde una subcarpeta de GitHub Pages.

Cada día, el workflow `update.yml` mira si hay releases nuevas, las prueba en un build temporal y en Chrome
y solo entonces mueve `versions.lock.json` y despliega; una release que falle se queda atrás y el resumen de
la ejecución dice por qué. Para quedarse en una versión concreta de una app, se pone `"pin": "v1.2.3"` en su
entrada de `apps.json`. La prueba en Chrome del deploy (`smoke.mjs`) sigue ahí como última red: si una app
falla, se avisa en el resumen y en las capturas, pero no bloquea el despliegue de las demás.

GitHub Pages admite sitios de 1 GB como mucho, y las apps juntas pesan más. Cuando el sitio no cabe, el build
**empaqueta** apps: guarda sus archivos grandes comprimidos con gzip (`archivo.gz`) y un service worker en la
carpeta de la app se los devuelve al navegador descomprimidos. La primera visita a una app empaquetada recarga
la página una vez, para que el service worker se haga cargo. Si ni empaquetando todas cabe, la más grande de
las que tienen copia alojada (`external`) pasa a enlazarla; si ninguna la tiene, se deja fuera la más grande.
Después solo se empaquetan las apps que hace falta para caber. Una app con service worker propio no se puede
empaquetar. En un navegador sin service workers (algunos modos privados) las apps empaquetadas no cargan.

## Licencia

El código de este repositorio (scripts, panel, workflow y tests) se publica bajo la [licencia MIT](LICENSE).

## Créditos y marcas

Cada aplicación pertenece a su proyecto y se distribuye bajo su licencia (MIT/Apache-2.0 o GPL-3.0; el
panel enlaza al código fuente de cada una). Los iconos de `icons/` proceden de sus repositorios y conservan
la licencia de cada proyecto, no la MIT de este repositorio: ver [`icons/SOURCES.md`](icons/SOURCES.md).

Este sitio no tiene relación con Adobe, Microsoft, Autodesk, Avid, Image-Line, Figma ni los autores de Paint.NET. Los nombres de sus
productos son marcas registradas de sus propietarios y solo se usan para indicar a qué programa sustituye
cada proyecto.
