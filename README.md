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

En la web, WordCraft no tiene autoguardado. Para no perder trabajo si se cierra el
navegador de golpe, `site/drafts.js` (`"drafts": true` en `apps.json`) pone WordCraft en su modo anfitrión y
guarda una copia del documento en el navegador (IndexedDB) mientras haya cambios sin guardar: a los 2 segundos
de dejar de escribir, y cada 10 como mucho si no paras. Lo escrito después de la última copia se pierde. Al
volver a abrir WordCraft, un aviso ofrece recuperar las copias o descartarlas. La copia se borra al guardar el
documento, al cerrarlo sin guardar o a los 30 días. Los borradores de documentos con contraseña no se guardan. Si tienes
varios abiertos en la misma pestaña, solo se copia el que tienes delante, y la copia se queda mientras alguno
siga sin guardar.

La lista Recientes de WordCraft guarda solo los nombres, y en la web no puede leer los archivos de tu equipo.
Por eso `site/drafts.js` guarda también en el navegador cada archivo que abres o guardas, y al pulsarlo en
Recientes lo abre tal como lo guardaste la última vez. Los que llevan contraseña se guardan cifrados y la piden al
abrirlos. Si el documento tiene cambios sin guardar de otra visita, antes ofrece recuperarlos. Dos archivos con el mismo nombre comparten copia: queda el último. Si cambias el archivo
con otro programa, ábrelo desde Archivo › Abrir, porque la copia no se entera. Si lo renombras en
WordCraft, guárdalo después para que se abra con el nombre nuevo. Al quitar un documento de
Recientes, su copia se borra en la primera visita pasado un día desde que se guardó.

Hay que saber tres cosas. En modo anfitrión, Guardar siempre descarga el archivo: en Chrome y Edge ya no sale
el diálogo del navegador para elegir dónde guardarlo. Las copias son del dominio entero (`<usuario>.github.io`),
así que cualquier app de esta web, o cualquier otra web de GitHub Pages de la misma cuenta, podría leerlas, y el
botón «Borrar datos» del panel no las borra. Y Safari borra estos datos si pasas 7 días sin entrar en la web.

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
