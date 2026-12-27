# Versiones

La versión es la de webCrafts, no la de las apps. La calcula `scripts/release.mjs` con los títulos de los PR fusionados
desde la última release:

| Título del PR | Qué número sube |
|---|---|
| `feat!:`, `fix!:` o cualquier tipo con exclamación | El primero |
| `feat:` | El segundo |
| `fix:` | El tercero |

Los demás cambios y las actualizaciones de las apps no sacan versión por sí solos. Esperan al siguiente `feat` o `fix` y
salen en sus notas.

Tras cada despliegue con algún `feat` o `fix` nuevo, `pages.yml` publica una pre-release con:

* Su etiqueta y sus notas, que cuentan lo que cambia desde la release anterior, sea pre-release o final.
* `webcrafts.tar`: la web ya construida. Para servirla, consulta
  [Publicar una copia propia](copia-propia.md#en-otro-servidor-con-una-release).
* `versions.json`: la lista de apps que lleva.

Si alguna app no se instala o falla la prueba en Chrome, no se publica nada y esos cambios salen en la siguiente.

El paso de pre-release a final es manual y está en [Mantenimiento](mantenimiento.md#publicar-una-versión-de-webcrafts).
