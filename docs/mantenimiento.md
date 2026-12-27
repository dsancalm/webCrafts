# Mantenimiento

## Fusionar la actualización diaria de las apps

Las versiones nuevas llegan en un único PR, «chore: actualiza las apps», que se renueva cada día hasta que se fusiona.

1. Abre el PR y pulsa «Approve workflows to run». GitHub pide este paso porque el PR lo abre un workflow.
2. Espera a que la CI termine en verde.
3. Fusiona el PR. La web se despliega sola.

Si el PR recibe otro commit antes de fusionarlo, hay que repetir los pasos.

El PR solo se puede abrir si está marcada la opción «Allow GitHub Actions to create and approve pull requests», en
Settings › Actions › General.

## Quedarse en una versión concreta de una app

1. Añade `"pin": "v1.2.3"` a la entrada de la app en `apps.json`.
2. Ejecuta `node scripts/notices.mjs` para que los avisos de licencias sean los de esa versión.
3. Sube los dos archivos en un PR.

Al fusionarlo, la web se despliega con esa versión.

## Descartar una versión que falla

Añade su etiqueta a `skipTags` en la entrada de la app en `apps.json`, por ejemplo `"skipTags": ["v1.2.3"]`, y sube el
cambio en un PR. La siguiente actualización diaria propone la última versión que no esté descartada.

## Publicar una versión de webCrafts

Las pre-releases salen solas, como se explica en [Versiones](versiones.md). Para pasar una a final:

1. Abre la pre-release en la página de [releases](https://github.com/dsancalm/webCrafts/releases) y pulsa editar.
2. Desmarca la opción de pre-release, márcala como la última y guarda los cambios.

Al fusionar un PR con squash, comprueba que GitHub propone el título del PR: si el PR tiene un solo commit, propone el
del commit, y de ese título sale la versión.
