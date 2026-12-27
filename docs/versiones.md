# Versiones

La versión corresponde a webCrafts, no a las apps que incluye. Se obtiene de los títulos de los PR fusionados desde la
última release:

| Título del PR | Efecto en la versión |
|---|---|
| `feat!:`, `fix!:` o cualquier tipo con una exclamación antes de los dos puntos | Incrementa el primer número |
| `feat:` | Incrementa el segundo número |
| `fix:` | Incrementa el tercer número |
| Cualquier otro | No genera versión |

Los cambios que no generan versión, incluidas las actualizaciones diarias de las apps, se publican con el siguiente
`feat` o `fix` y figuran en sus notas.

Al fusionar con squash se debe comprobar que GitHub propone el título del PR, ya que si el PR tiene un solo commit
propone el del commit.

## Publicación

Después de cada despliegue que incluya algún `feat` o `fix` nuevo, el workflow `pages.yml` publica una pre-release con su
etiqueta, sus notas y los siguientes archivos:

* `webcrafts.tar`: la web ya construida. El [README](../README.es.md#copia-propia-en-otro-servidor) indica cómo servirla.
* `versions.json`: la versión y la lista de apps que contiene. También está dentro de `webcrafts.tar`.

Las notas describen los cambios desde la release anterior, sea pre-release o final.

Si alguna app no se instala o falla la prueba en Chrome, no se publica nada y esos cambios salen en la siguiente release.

El paso de pre-release a final es manual: se edita la release en GitHub y se marca como la última.
