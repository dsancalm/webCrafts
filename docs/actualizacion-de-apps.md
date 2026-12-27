# Actualización de las apps

El workflow `update.yml` se ejecuta todos los días y realiza los siguientes pasos:

1. Busca releases nuevas de cada app.
2. Comprueba que su licencia es una de las que acepta el proyecto.
3. Las prueba en una construcción temporal y en Chrome.
4. Con las que superan las comprobaciones, actualiza `versions.lock.json` y `THIRD-PARTY-NOTICES.md` en un PR titulado
   «chore: actualizar las apps».

Si una release falla, su app se queda en la versión que tenía y las demás continúan. El motivo figura en el resumen de
la ejecución.

## El PR de actualización

Hay un único PR, desde la rama `apps-update`, que se renueva cada día hasta que se fusiona. Para fusionarlo:

1. Se pulsa «Approve workflows to run» en el PR. GitHub lo exige porque el PR lo abre un workflow.
2. Se espera a que la CI termine en verde.
3. Se fusiona con «Create a merge commit» o «Squash and merge». La fusión despliega la web.

No se debe usar «Rebase and merge»: la rama conserva los commits de los días anteriores, y el rebase los volvería a
aplicar, incluidas las versiones que ya no están en el PR.

El contenido se calcula de nuevo cada día a partir de `main`, por lo que la rama no se debe editar a mano. Si una app no
supera las comprobaciones un día, sale del PR y vuelve cuando las supera. Si no queda ninguna actualización pendiente, el
PR se cierra. Cuando no hay cambios respecto al día anterior, el PR no se modifica y conserva el resultado de la CI.

El despliegue repite la prueba en Chrome (`smoke.mjs`) como última comprobación. Si una app falla en ese punto, el fallo
aparece en el resumen y en las capturas, pero no detiene el despliegue de las demás.

Para que el workflow pueda abrir el PR, en Settings → Actions → General debe estar marcada la opción «Allow GitHub
Actions to create and approve pull requests».

## Fijar la versión de una app

Para mantener una app en una versión concreta, o para descartar una actualización del PR, se debe añadir
`"pin": "v1.2.3"` a su entrada de `apps.json`.
