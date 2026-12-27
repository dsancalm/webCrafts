# Publicar una copia propia

## En GitHub Pages, con un fork

1. Haz un fork del repositorio.
2. Activa los workflows en la pestaña Actions.
3. En Settings › Pages › Source, elige «GitHub Actions».
4. Para recibir la actualización diaria de las apps, marca «Allow GitHub Actions to create and approve pull requests» en
   Settings › Actions › General.
5. En la pestaña Actions, lanza `Build and deploy to GitHub Pages`.

## En otro servidor, con una release

1. Descarga `webcrafts.tar` de la [última release](https://github.com/dsancalm/webCrafts/releases).
2. Descomprime el archivo en una carpeta vacía.
3. Publica la carpeta con cualquier servidor de archivos estáticos, con HTTPS o en `localhost`. Sin eso el navegador no
   deja usar service workers y hay apps que no cargan.
