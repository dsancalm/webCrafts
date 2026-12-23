# webCrafts

Una web estática que se despliega gratis en GitHub Pages y junta en un panel las versiones web de apps de
código abierto que sustituyen a programas creativos y de oficina: PhotoCraft, VectorCraft, WordCraft,
GridCraft, FilmCraft, SolidCraft, NoteCraft, MailCraft, TextureCraft, Paint.RS y alguna más. La idea sale de
[playground.daijro.dev](https://playground.daijro.dev/) ([daijro/openplayground](https://github.com/daijro/openplayground)),
pero está hecha desde cero y no tiene servidor. Cada app es el zip web oficial de una release de su
repositorio en GitHub, la que marca `versions.lock.json`, con los ajustes justos para que funcione desde una
subcarpeta de GitHub Pages.

Todos los días el workflow `update.yml` busca releases nuevas y las prueba en un build temporal y en Chrome.
Solo si pasan actualiza `versions.lock.json` y despliega. Si una release falla, se queda atrás y el resumen de
la ejecución dice por qué. Para quedarte en una versión concreta de una app, pon `"pin": "v1.2.3"` en su
entrada de `apps.json`. La prueba en Chrome del despliegue (`smoke.mjs`) sigue ahí como última red: si una
app falla, sale en el resumen y en las capturas, pero no frena el despliegue de las demás.

GitHub Pages admite sitios de 1 GB como mucho y las apps juntas pesan más. Cuando la web no cabe, el build empaqueta
apps: guarda sus archivos grandes comprimidos con gzip (`archivo.gz`) y un service worker en la carpeta de la
app se los da al navegador ya descomprimidos. La primera vez que abres una app empaquetada, la página se
recarga una vez para que el service worker tome el control. Si ni empaquetándolas todas cabe la web, la más grande
de las que tienen copia alojada (`external`) pasa a ser un enlace a esa copia, y si ninguna la tiene, se deja
fuera la más grande. Después solo se empaquetan las apps que hagan falta para caber. Una app con service
worker propio no se puede empaquetar, y en un navegador sin service workers (algunos modos privados) las
apps empaquetadas no cargan.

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
PdfCraft, SoundCraft, TextureCraft, MaterialCraft y Lemon Studio, porque no dan una copia del documento sin guardarlo.
LightCraft, LightCraft Classic, FilmCraft, EffectCraft, FireCraft y MailCraft ya guardan su trabajo en el navegador
ellas solas. NoteCraft y Paint.RS se quedan fuera: no piden los archivos al navegador de una forma que podamos guardar.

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

Tras cada despliegue con algo que publicar, `pages.yml` deja al día una única release en borrador con sus notas y la web
ya construida (`webcrafts.tar`). Si alguna app no se instala o falla la prueba en Chrome, no la toca. Publicarla es a
mano, y entonces GitHub crea la etiqueta. Si le falta `webcrafts.tar`, la subida se cortó: relanza el trabajo ese mismo
día o espera al siguiente despliegue. Lo que edites en el borrador se pierde en el siguiente despliegue, así que edítalo
justo antes de publicar.

Para servir una release desde otro sitio, descomprime `webcrafts.tar` en una carpeta vacía y ponla en cualquier servidor
de archivos estáticos, con HTTPS o en `localhost`: sin eso el navegador no deja usar service workers y hay apps que no cargan.

## Licencia

El código de este repositorio (scripts, panel, workflows y tests) va con [licencia MIT](LICENSE).

## Créditos y marcas

Cada app es de su proyecto y va con su licencia (MIT/Apache-2.0 o GPL-3.0). El panel enlaza al código de
cada una. Los iconos de `icons/` vienen de sus repositorios y mantienen la licencia de su proyecto, no la MIT
de este repositorio: mira [`icons/SOURCES.md`](icons/SOURCES.md).

La letra del panel es [Bricolage Grotesque](https://github.com/ateliertriay/bricolage), con licencia
[SIL OFL 1.1](site/fonts/OFL.txt).

Esta web no tiene nada que ver con Adobe, Microsoft, Autodesk, Avid, Image-Line, Figma ni los autores de
Paint.NET. Los nombres de sus productos son marcas registradas de sus dueños y solo aparecen para decir a qué
programa sustituye cada proyecto.
