# Actualización de las apps

El workflow `update.yml` se ejecuta todos los días y realiza los siguientes pasos:

1. Busca releases nuevas de cada app.
2. Comprueba que su licencia es una de las que acepta el proyecto.
3. Las prueba en una construcción temporal y en Chrome.
4. Con las que superan las comprobaciones, actualiza `versions.lock.json` y `THIRD-PARTY-NOTICES.md`, y despliega la web.

Si una release falla, su app se queda en la versión que tenía y las demás continúan. El motivo figura en el resumen de
la ejecución.

El despliegue repite la prueba en Chrome (`smoke.mjs`) como última comprobación. Si una app falla en ese punto, el fallo
aparece en el resumen y en las capturas, pero no detiene el despliegue de las demás.

## Fijar la versión de una app

Para mantener una app en una versión concreta, se debe añadir `"pin": "v1.2.3"` a su entrada de `apps.json`.
