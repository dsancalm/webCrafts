# Comandos

Los comandos se ejecutan desde la raíz del repositorio, después de `npm ci`.

| Comando | Qué hace |
|---|---|
| `npm run build -- --only wordcraft,gridcraft` | Genera la web en `dist/` solo con esas apps. Sin `--only` se descargan todas, casi 1 GB |
| `npm run serve` | Sirve `dist/` en <http://localhost:8080/webCrafts/> |
| `npm run list` | Indica qué release de cada app se instalaría |
| `npm run lint` | Revisa el código con oxlint |
| `npm test` | Ejecuta los tests unitarios. Necesita `zip` |
| `npm run test:browser` | Ejecuta los tests en Chrome |
| `npm run smoke` | Abre en Chrome cada app de `dist/` y comprueba que carga |
| `node scripts/update.mjs` | Pone en `versions.lock.json` la última release de cada app, también la de una recién añadida a `apps.json` |
| `node scripts/notices.mjs` | Regenera `THIRD-PARTY-NOTICES.md` tras cambiar `apps.json` o `versions.lock.json` |

Las opciones de cada script están al principio de su archivo, en `scripts/`.

## Variables de entorno

* `GITHUB_TOKEN`: token de GitHub para consultar las releases. Sin él, GitHub limita las consultas a 60 por hora.
* `CHROME_PATH`: ruta del Chrome o Chromium que abren los tests y `npm run smoke`, si no se encuentra solo.
