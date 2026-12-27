# Borradores y archivos recientes

`site/drafts.js` añade a algunas apps dos funciones que no tienen en la web: guardar borradores y volver a abrir los
archivos recientes. Todo se guarda en el navegador (IndexedDB).

## Borradores

WordCraft, GridCraft, DeckCraft, CADCraft y FigCraft no tienen autoguardado en la web. Para no perder trabajo si el
navegador se cierra de golpe, se ponen en su modo anfitrión (`"drafts": true` en `apps.json`) y se guarda una copia del
documento mientras haya cambios sin guardar: a los 2 segundos de dejar de escribir, y cada 10 como máximo si no se para. Lo
escrito después de la última copia se pierde.

Al volver a abrir la app, un aviso ofrece recuperar las copias o descartarlas. La copia se borra al guardar el documento,
al cerrarlo sin guardar o a los 30 días.

Los borradores tienen estos límites:

* Con varios documentos abiertos en la misma pestaña, solo se copia el que está delante. La copia se queda mientras
  alguno siga sin guardar.
* GridCraft espera a que termine la edición de la celda o el cuadro de texto.
* CADCraft recupera el dibujo como DXF aunque fuera un DWG, sin lo que ese formato no admite.
* Los documentos con contraseña no se guardan. En GridCraft eso solo se detecta en `.xlsx` y `.xlsm`: la copia de un `.xls`
  o `.xlsb` con contraseña se guarda sin ella.
* En modo anfitrión, Guardar siempre descarga el archivo. En Chrome y Edge no aparece el diálogo del navegador para elegir
  dónde guardarlo.

## Archivos recientes

La lista Recientes de WordCraft guarda solo los nombres, y en la web no puede leer los archivos del equipo. Por eso
`site/drafts.js` guarda también cada archivo que se abre o se guarda, y al pulsarlo en Recientes lo abre tal como se guardó
la última vez.

* Los archivos con contraseña se guardan cifrados y la piden al abrirlos.
* Si el documento tiene cambios sin guardar de otra visita, antes se ofrece recuperarlos.
* Dos archivos con el mismo nombre comparten copia: queda el último.
* Si el archivo se cambia con otro programa, hay que abrirlo desde Archivo › Abrir, porque la copia no se actualiza.
* Si se renombra en WordCraft, hay que guardarlo después para que se abra con el nombre nuevo.
* Al quitar un documento de Recientes, su copia se borra en la primera visita pasado un día desde que se guardó.

Las otras apps no tienen lista de recientes en la web. En GridCraft, DeckCraft, CADCraft, FigCraft, VectorCraft,
PhotoCraft, DesignCraft, PdfCraft, SoundCraft, TextureCraft, MaterialCraft y Lemon Studio (`"recents": true` en
`apps.json`), al pulsar Abrir aparece antes una lista con los archivos abiertos o guardados ahí, y un botón para buscar en
el equipo. De cada app se guardan los 20 últimos documentos y otros 20 archivos de otros tipos. No se guardan las carpetas
ni las aperturas de más de 20 archivos a la vez.

## Apps que no usan estas funciones

* VectorCraft guarda sus propias copias cada 2 minutos y las ofrece al volver, si han pasado unos 6 minutos desde el
  cierre. No tiene borradores de webCrafts.
* PhotoCraft, DesignCraft, PdfCraft, SoundCraft, TextureCraft, MaterialCraft y Lemon Studio tampoco tienen borradores,
  porque no dan una copia del documento sin guardarlo.
* LightCraft, LightCraft Classic, FilmCraft, EffectCraft y FireCraft guardan su trabajo en el navegador por su cuenta.
* NoteCraft no pide los archivos al navegador de una forma que se pueda guardar.

## Privacidad y duración de los datos

Las copias son del dominio entero (`<usuario>.github.io`), así que cualquier app de esta web, o cualquier otra web de
GitHub Pages de la misma cuenta, podría leerlas. El botón «Borrar datos» del panel no las borra. Safari borra estos datos
tras 7 días sin entrar en la web.
