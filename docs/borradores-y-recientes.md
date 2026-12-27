# Borradores y archivos recientes

El script `site/drafts.js` guarda en el navegador (IndexedDB) copias del trabajo sin guardar y de los archivos abiertos
o guardados. Se activa para cada app en `apps.json`: `"drafts": true` incluye ambas funciones, y `"recents": true` solo
los archivos recientes.

| Apps | Borradores | Archivos recientes |
|---|---|---|
| WordCraft | Sí | Sí, en su propia lista Recientes |
| GridCraft, DeckCraft, CADCraft, FigCraft | Sí | Sí |
| VectorCraft | No, guarda sus propias copias | Sí |
| PhotoCraft, DesignCraft, PdfCraft, SoundCraft, TextureCraft, MaterialCraft, Lemon Studio | No, no dan una copia del documento sin guardarlo | Sí |
| LightCraft, LightCraft Classic, FilmCraft, EffectCraft, FireCraft, SolidCraft | No, ya guardan su trabajo en el navegador | No |
| NoteCraft | No | No, no pide los archivos al navegador de una forma que permita guardarlos |

VectorCraft guarda sus copias cada 2 minutos y las ofrece al volver a abrir la app cuando han pasado unos 6 minutos
desde el cierre.

## Borradores

WordCraft, GridCraft, DeckCraft, CADCraft y FigCraft no tienen autoguardado en su versión web. Para no perder el trabajo
si el navegador se cierra de forma inesperada, `site/drafts.js` activa su modo anfitrión y guarda una copia del documento
mientras tenga cambios sin guardar. La copia se hace 2 segundos después de dejar de escribir y, si se escribe sin
pausas, cada 10 segundos como máximo. Lo escrito después de la última copia se pierde.

Al volver a abrir la app, un aviso permite recuperar las copias o descartarlas. Cada copia se borra al guardar el
documento, al cerrarlo sin guardar o a los 30 días.

Se deben tener en cuenta los siguientes casos:

* Con varios documentos abiertos en la misma pestaña, solo se copia el que está delante. La copia se conserva mientras
  alguno siga sin guardar.
* GridCraft espera a que se termine de escribir en la celda o el cuadro de texto.
* CADCraft recupera el dibujo como DXF aunque el original fuera un DWG, sin los elementos que ese formato no admite.
* Los documentos con contraseña no se copian. En GridCraft la contraseña solo se detecta en `.xlsx` y `.xlsm`, por lo que
  la copia de un `.xls` o `.xlsb` protegido se guarda sin contraseña.

## Archivos recientes en WordCraft

La lista Recientes de WordCraft solo guarda los nombres, y la versión web no puede leer los archivos del equipo. Por ese
motivo, `site/drafts.js` guarda también cada archivo que se abre o se guarda. Al pulsarlo en Recientes, se abre tal como
se guardó la última vez. Si el documento tiene cambios sin guardar de otra visita, antes se ofrece recuperarlos.

* Los archivos con contraseña se guardan cifrados y la solicitan al abrirlos.
* Dos archivos con el mismo nombre comparten copia y se conserva el último.
* Si el archivo se modifica con otro programa, la copia no se actualiza. En ese caso se debe abrir desde Archivo › Abrir.
* Si el documento se renombra en WordCraft, se debe guardar después para que se abra con el nombre nuevo.
* Al quitar un documento de Recientes, su copia se borra en la primera visita después de que haya pasado un día desde que
  se guardó.

## Archivos recientes en las demás apps

Las demás apps no tienen lista de recientes en la web. En las que lo admiten, al pulsar Abrir aparece primero una lista
con los archivos abiertos o guardados en ellas y un botón para buscar en el equipo.

De cada app se guardan los 20 últimos documentos y otros 20 archivos de otros tipos. No se guardan las carpetas ni las
selecciones de más de 20 archivos.

## Limitaciones

* En modo anfitrión, Guardar siempre descarga el archivo. En Chrome y Edge no aparece el diálogo del navegador para
  elegir la ubicación.
* Las copias pertenecen al dominio completo (`<usuario>.github.io`). Cualquier app de esta web, o cualquier otra web de
  GitHub Pages de la misma cuenta, podría leerlas. El botón «Borrar datos» del panel no las borra.
* Safari borra estos datos si pasan 7 días sin entrar en la web.
