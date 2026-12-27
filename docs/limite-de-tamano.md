# Límite de tamaño

GitHub Pages admite sitios de 1 GB como máximo, y las apps juntas ocupan más. Cuando la web no cabe, la construcción
empaqueta apps: guarda sus archivos grandes comprimidos con gzip (`archivo.gz`), y un service worker situado en la
carpeta de la app los entrega al navegador ya descomprimidos.

La primera vez que se abre una app empaquetada, la página se recarga una vez para que el service worker tome el control.

## Qué apps se empaquetan

La construcción sigue este orden:

1. Calcula el tamaño de la web con todas las apps empaquetadas.
2. Si aun así no cabe, retira la app más grande de las que tienen una copia alojada (`external`) y la sustituye por un
   enlace a esa copia. Si ninguna la tiene, deja fuera la más grande. Este paso se repite hasta que la web cabe.
3. Por último, deja sin empaquetar todas las apps que puede, de modo que solo se empaquetan las necesarias para no
   superar el límite.

## Limitaciones

* Una app con service worker propio no se puede empaquetar.
* En un navegador sin service workers, como ocurre en algunos modos privados, las apps empaquetadas no cargan.
