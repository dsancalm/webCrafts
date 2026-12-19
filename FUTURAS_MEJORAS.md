# Futuras mejoras: compilar las apps para que vayan más rápido

Ahora webCrafts sirve el zip web oficial de la release de cada app que marca versions.lock.json. Aquí va lo
que ganaríamos compilando las apps nosotros, cómo lo hace la web original
([playground.daijro.dev](https://playground.daijro.dev/), repositorio
[daijro/openplayground](https://github.com/daijro/openplayground)) y los pasos para hacerlo aquí.

## Qué publican las apps

Las apps están hechas en Rust y se compilan a WebAssembly (un archivo `.wasm`, que es el programa que
ejecuta el navegador). Cuando preparan la versión web, todos los proyectos pasan ese `.wasm` por
`wasm-opt -Oz`, que optimiza para tamaño: el archivo baja antes, pero el código va algo más lento.

Se ve en el `index.html` de PhotoCraft, VectorCraft, WordCraft, GridCraft, CADCraft y SolidCraft
(`data-wasm-opt="z"`). Además, Rust no activa por defecto las instrucciones SIMD de WebAssembly.

## Por qué merecería la pena

- Las apps de foto, vídeo, efectos y audio se pasan mucho tiempo en bucles numéricos (filtros, mezcla de
  capas, decodificación, renderizado por CPU). Ahí es donde más ayudan SIMD y optimizar para velocidad.
- Con el código en nuestras manos podemos parchear un fallo en vez de saltarnos la release rota
  (`skipTags` en `apps.json`, como pasó con la v0.8.0 de DeckCraft), sin esperar a que lo arregle el proyecto.
- Las apps se podrían integrar mejor con la web, por ejemplo para que todas sigan el tema claro u oscuro
  del sistema.

La ganancia real no está medida. Lo primero del plan es medirla.

## Lo que cuesta

- Compilar lleva tiempo. Son apps Rust grandes: cuenta con decenas de minutos por app y canal. En GitHub
  Actions es gratis para repositorios públicos, con un límite de 6 h por job.
- Hay que mantener las recetas. Cada proyecto usa su propia versión de Trunk y wasm-bindgen y su propio script de
  empaquetado (PhotoCraft trocea el `.wasm` en partes y Lemon Studio tiene su propio script de build). Los
  parches se rompen cuando cambia el código del proyecto.
- Ocupa más. `-O3` y SIMD dan `.wasm` más grandes. GitHub Pages admite 1 GB por sitio como mucho (en
  diciembre de 2026 las apps sin comprimir ya pasaban de 1,3 GB). El build ya las empaqueta (paso 4).

## Cómo lo hace el original

Sacado de leer su repositorio. Ese repositorio no tiene licencia: se puede estudiar, pero su código no
se puede copiar y hay que escribirlo de nuevo.

1. Compila cada app desde el código fuente en GitHub Actions, para dos canales: el tag de la última release y
   el último commit de la rama principal (el interruptor «Use latest commits» de su panel).
2. Activa SIMD (`simd128`) metiendo en el proyecto un `.cargo/config.toml` con
   `rustflags = ["-Ctarget-feature=+simd128"]` antes de compilar.
3. Optimiza para velocidad: quita el `wasm-opt` que el `index.html` de cada proyecto le pide a Trunk (el
   `-Oz`) y luego pasa su propio `wasm-opt -O3` sobre el resultado, con las mismas features del módulo
   (`--enable-simd`, `--enable-bulk-memory`, etc.).
4. Parchea cada app con ficheros de reglas del tipo «busca este código y mete este otro», más algunos diffs.
   Así conecta las apps a su explorador de archivos y a la colaboración en tiempo real, hace que sigan el
   tema del sistema y corrige fallos (el de DeckCraft también).
5. Mejora el rendimiento en ejecución, en parte con parches y en parte con un script que mete en cada página:
   - compila los shaders en segundo plano para que la app no se congele;
   - dibuja los visores en la GPU de la propia página en vez de en workers;
   - en vídeo, copia los fotogramas a la GPU directamente en YUV y tira los que llegan tarde;
   - en LightCraft y LightCraft Classic, precarga las fotos de al lado en workers.
6. Comprime los `.wasm` con gzip y un script de la página los descomprime en el navegador
   (`DecompressionStream`). Le hace falta porque su hosting (Cloudflare) no acepta archivos de más de 25 MiB.
7. Sube cada build como asset de una release llamada `builds` en su propio repositorio. Al montar la web usa
   su build si existe para esa versión. Si no existe o falló, sirve la release oficial.
8. Lo lanza todo cada 15 minutos para pillar releases y commits nuevos.

## Pasos para hacerlo en webCrafts

### 0. Medir antes de meterse en esto

Compilar a mano 2 o 3 apps (PhotoCraft, FilmCraft, LightCraft) con SIMD y `-O3` y compararlas con la release
oficial: tiempo de carga, lo que tarda en aplicar un filtro pesado y fotogramas por segundo al reproducir. Si no se
nota, no compensa lo que cuesta mantenerlo.

### 1. Recetas de compilación en `apps.json`

Meter en cada app un bloque `build` opcional con lo que cambia de un proyecto a otro:

- carpeta de la app web dentro del repo;
- comando de build (Trunk o el script del proyecto);
- versiones de Trunk y wasm-bindgen (la de wasm-bindgen tiene que ser exactamente la de su `Cargo.lock`);
- pasos de empaquetado especiales (PhotoCraft trocea el `.wasm`).

Las apps sin bloque `build` siguen con la release oficial.

### 2. Un workflow nuevo, `build-apps.yml`, aparte del de Pages

- Una matriz con una entrada por cada app que tenga receta, para compilarlas en paralelo.
- Instalar Rust estable con el target `wasm32-unknown-unknown`, Trunk, `wasm-bindgen-cli` y `binaryen`
  (`wasm-opt`), y cachear Cargo (por ejemplo con `Swatinem/rust-cache`) para que las recompilaciones sean
  incrementales.
- Bajar el código del proyecto en el tag que tiene en `versions.lock.json` (o en su `pin`).
- Activar SIMD con `RUSTFLAGS="-C target-feature=+simd128"` o con un `.cargo/config.toml`, sin pisar los
  flags que ya tenga el proyecto.
- Compilar con el `wasm-opt` de Trunk apagado (`data-wasm-opt="0"` en su `index.html`) y después pasar
  `wasm-opt -O3` con las features del módulo.
- Empaquetar el resultado como `<id>-<tag>-<hash>.zip` y subirlo a una release `builds` de este repositorio
  con `gh release upload`. Si una app falla, el job falla solo para esa app.

### 3. Usar nuestras builds en `scripts/build.mjs`

Para cada app: si en la release `builds` hay un zip para el tag que toca, se instala ese. Si no, la release
oficial como ahora. El panel podría marcar qué apps van optimizadas.

### 4. Servir los `.wasm` comprimidos

Hecho en diciembre de 2026. Cuando el sitio no cabe en el presupuesto, el build empaqueta las apps más grandes (`packApp` en
`scripts/lib/install.mjs`): guarda sus archivos grandes como `.gz` y el service worker de la carpeta de cada
app (`site/coi-sw.js`) los sirve descomprimidos, también a los workers.

Falta: las apps con service worker propio (EffectCraft y SolidCraft tienen `sw.js`) no se pueden empaquetar.

### 5. Parches (opcional)

Una carpeta `patches/<id>/` con diffs que se aplican con `git apply` antes de compilar. Si un parche no
entra porque el proyecto ha cambiado, se compila sin él o se usa la release oficial, sin romper el resto.

### 6. Comprobar

- Ampliar el smoke test para que pruebe también nuestras builds.
- Repetir las mediciones del paso 0 en la web publicada.

## Otras mejoras posibles

- Un canal de últimos commits: con lo anterior montado, compilar también la rama principal de cada app y
  publicarla en `/head/<id>/`, con un interruptor en el panel.
- Un explorador de archivos en el navegador que guarde los documentos en el almacenamiento del navegador
  (OPFS), como hace el original. Solo valdría para las apps que lo soporten o que se parcheen para usarlo.
