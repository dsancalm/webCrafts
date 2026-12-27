# Límite de tamaño

GitHub Pages admite sitios de 1 GB como máximo y las apps juntas pesan más. Cuando la web no cabe, el build empaqueta
apps: guarda sus archivos grandes comprimidos con gzip (`archivo.gz`) y un service worker en la carpeta de la app se los
entrega al navegador ya descomprimidos. La primera vez que se abre una app empaquetada, la página se recarga una vez para
que el service worker tome el control.

Si la web no cabe ni con todas las apps empaquetadas, la más grande de las que tienen copia alojada (`external` en
`apps.json`) pasa a ser un enlace a esa copia. Si ninguna la tiene, se deja fuera la más grande. Después solo se empaquetan
las apps que hagan falta para caber.

Una app con service worker propio no se puede empaquetar. En un navegador sin service workers, como algunos modos
privados, las apps empaquetadas no cargan.
