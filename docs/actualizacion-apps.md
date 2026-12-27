# Actualización de las apps

`versions.lock.json` indica la release de cada app que se instala en la web. Todos los días, el workflow `update.yml`
busca releases nuevas y las comprueba en este orden:

1. La licencia de la app es una de las que acepta el proyecto.
2. La app se instala en un build temporal.
3. La app carga en Chrome.

Con las que pasan se actualizan `versions.lock.json` y `THIRD-PARTY-NOTICES.md`, y el cambio se propone en un PR. El
workflow no escribe en `main`. Mientras el PR siga abierto, cada día se vuelve a generar a partir de `main` y se renueva
el mismo, así que siempre contiene todo lo pendiente. Si deja de haber algo que actualizar, se cierra.

Si una release falla, las demás apps siguen. La que falla se queda en la versión que ya estaba pendiente en el PR, si vuelve
a pasar las pruebas, o en la que tiene `main`. Si ese día no se puede consultar el repositorio de una app, se queda en la
pendiente sin probarla de nuevo. El resumen de la ejecución indica el motivo.

La instalación y la prueba en Chrome se repiten en cada PR y en cada despliegue. En un PR, un fallo deja la CI en rojo. En
el despliegue aparece en el resumen y en las capturas, pero no frena la publicación de las demás apps.

Los pasos para fusionar el PR o fijar la versión de una app están en [Mantenimiento](mantenimiento.md).
