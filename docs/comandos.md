# Comandos

A continuación se indican los comandos disponibles. Todos se ejecutan desde la raíz del repositorio, después de `npm ci`.

| Comando | Descripción |
|---|---|
| `npm run build -- --only wordcraft,gridcraft` | Construye la web en `dist/` solo con las apps indicadas. Sin `--only` las descarga todas, casi 1 GB |
| `npm run serve` | Sirve `dist/` en <http://localhost:8080/webCrafts/> |
| `npm run list` | Muestra la release de cada app que se instalaría |
| `npm run lint` | Revisa el código con oxlint |
| `npm test` | Ejecuta los tests unitarios, que necesitan `zip` |
| `npm run test:browser` | Ejecuta los tests en Chrome |
| `npm run smoke` | Abre en Chrome cada app de `dist/` y comprueba que carga |
| `node scripts/update.mjs` | Anota en `versions.lock.json` la última release de cada app, incluidas las recién añadidas a `apps.json` |
| `node scripts/notices.mjs` | Regenera `THIRD-PARTY-NOTICES.md`. Es necesario tras modificar `apps.json` o `versions.lock.json` |

GitHub limita las consultas sin identificar a 60 por hora. Para superar ese límite se debe indicar un token en la
variable de entorno `GITHUB_TOKEN`.
