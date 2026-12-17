# Riftbound · Mis cartas

Dashboard para llevar tu colección de Riftbound, montar mazos y saber qué te falta (y qué amigo lo tiene).
HTML + JavaScript (módulos ES), sin frameworks ni compilación. Tema oscuro, pensado para el móvil e instalable como app.

## Arrancar

Necesitas Node 18 o superior (ya lo tienes). Desde esta carpeta:

```powershell
node scripts/serve.mjs
```

Abre **http://localhost:5173**. En el móvil (misma wifi) usa la dirección `http://IP-del-PC:5173` que muestra la consola.
No abras `index.html` con doble clic: el navegador no deja cargar el catálogo desde un archivo.

Para instalarla: en Chrome/Edge, menú → «Instalar app» (en el móvil: «Añadir a pantalla de inicio»).

## Flujo

1. **Escanea tus cartas** con una app (Riftarc, CardNexus, Riftmana, RiftScan…) y **exporta el CSV**.
2. **Importar** → elige el CSV → revisa la vista previa:
   - **Sumar** a mi colección (para ir añadiendo cartas nuevas: es la opción por defecto).
   - **Restar** (cartas vendidas o cambiadas).
   - **Reemplazar** toda la colección.
   - Las filas que no se reconocen salen en una lista: busca la carta correcta y pulsa su foto para corregirla.
   - Tras importar aparece **Deshacer** unos segundos.
3. **Colección**: buscador con foto, filtros por edición/tipo/dominio, «Catálogo» para ver todas las cartas y «No tengo».
   Toca una carta para ver precio, enlace a Cardmarket y sumar/restar copias normales o foil a mano.
4. **Mazos**: pega una lista (Riftmana, Piltover Archive, TCG Arena…) y verás:
   - si es legal en construido (1 Leyenda + su Campeón, 40 cartas en el principal con el campeón, máx. 3 copias,
     12 runas, 3 campos de batalla distintos, cartas solo de los dominios de la leyenda, máx. 3 Signature de su campeón);
   - cuántas cartas te faltan, cuánto cuestan (impresión más barata en Cardmarket, con enlace);
   - qué amigo tiene cada una, y un mensaje listo para pedírselas.
   Cualquier impresión (arte alternativo, overnumbered, foil…) cuenta como la carta.
5. **Amigos**: «Descargar mi archivo para amigos» y pásaselo; tú importas el suyo (o directamente su CSV de escaneo).

### Formatos de CSV aceptados

- **CardNexus**: `Quantity, Card Name, Collector Number, Expansion, Condition, Language, Finish…`
- **Riftmana**: `Card ID (OGN-030), Normal, Foil`
- **Genérico**: cualquier CSV con columnas de nombre y/o código y cantidad (separador `,` `;` o tabulador; cabeceras en inglés o español).
- **Escáner `code,name,count`**: `SFD-110a,Fiora, Peerless,1` (nombres con comas sin comillas, filas repetidas que se suman).
- **Excel (.xlsx)**: se convierte solo (también si cada celda de la columna A es una línea CSV). Necesita internet la primera vez para cargar el lector.
- **Lista simple**: líneas `3 Jinx, Demolitionist`.
- Las fichas (tokens, p. ej. `SFD-T01 Mech`) se ignoran y se indica cuántas.

Se empareja primero por código (`ogn-030`, `ogn-030a`, `unl-229*`, o número + edición) y si no por nombre.

### Formato de lista de mazo

```
Legend:
1 Jinx, Loose Cannon
Champion:
1 Jinx, Demolitionist
MainDeck:
3x Blazing Scorcher (OGN-001)
3 Cleave
Battlefields:
1 Altar to Unity
Runes:
6 Fury Rune
6 Chaos Rune
Sideboard:
```

Si no pones secciones, se deducen por el tipo de carta y el campeón se elige solo. Ejemplo completo: `tests/sample-deck.txt`.

## Datos y precios

`data/cards.json` se genera con:

```powershell
node scripts/bake-data.mjs
```

- Catálogo: RiftHunt (`api.rifthunt.com/bulk/cards`), con Riftcodex de respaldo.
- Precios: guía de precios pública de Cardmarket (precio *trend* en €, normal y foil).
  Las cartas que solo existen en foil (todas las Rare, Epic y Showcase) usan el precio foil: los datos «normal» de Cardmarket
  para ellas salen de anuncios sueltos y no son fiables. Si el trend es más de 3× la media de 30 días, se usa la media.
- La app no llama a ninguna API al usarse (salvo las imágenes de las cartas). Vuelve a ejecutar el script para actualizar precios.
- `.github/workflows/bake.yml` lo hará solo cada día si algún día subes esto a GitHub (con GitHub Pages).

## Guardado

- **Modo local** (por defecto): todo se guarda en el navegador. En Ajustes puedes descargar/restaurar una copia de seguridad.
  Ojo: cada navegador/dispositivo tiene sus propios datos.
- **Modo nube** (Supabase, ya configurado en `config.js`): al abrir la app pide **Entrar / Crear cuenta** (email + contraseña)
  o **Seguir sin cuenta**. Con cuenta, la colección y los mazos se sincronizan entre móvil y PC.
  - La primera vez que entras, si este navegador tenía cartas sin cuenta, te ofrece **subirlas** (se suman; no se borra nada).
  - **Amigos**: en «Amigos» tienes tu código y un **enlace de invitación** (`…/#amigo=CODIGO`). Quien lo abre con su cuenta te añade
    y ve tu colección y mazos; en «Mazos» verás qué amigo tiene cada carta que te falta.
  - Los cambios a mano (+/−) se guardan en lote tras una pausa; importar CSV (sumar/restar/reemplazar/deshacer) sube solo lo que cambia.
  - Si el registro pide confirmar el email: Supabase → Authentication → Sign In / Providers → Email → desactiva «Confirm email».
  - Para usar otro proyecto: `supabase/schema.sql` en el SQL Editor y cambia `config.js`.

## Publicarla (GitHub Pages, gratis)

La app es estática: basta con subir esta carpeta a un repositorio de GitHub y activar Pages.
1. Crea un repositorio (p. ej. `riftbound`) y sube esta carpeta (incluido `config.js` y `data/cards.json`).
2. Settings → Pages → Source: **GitHub Actions**. El workflow `.github/workflows/bake.yml` actualiza precios cada día y publica.
3. La URL será `https://TU-USUARIO.github.io/riftbound/`. Añádela en Supabase → Authentication → URL Configuration (Site URL).
4. Pásales a tus amigos tu enlace de invitación (Amigos → Copiar enlace).
## Pruebas

```powershell
node tests/run-tests.mjs
```

Comprueba los CSV de ejemplo (`tests/sample-*.csv`), sumar/restar/reemplazar, las reglas de mazo y el cálculo de faltantes con un amigo.

## Estructura

```
index.html, styles.css, manifest.json, sw.js, icon.svg
js/app.js       interfaz (colección, importar, mazos, amigos, ajustes)
js/catalog.js   catálogo, búsqueda y emparejamiento
js/csv.js       lectura de CSV
js/deck.js      lista de mazo, reglas y faltantes
js/store.js     guardado local / Supabase
scripts/        bake-data.mjs (datos), serve.mjs (servidor local)
supabase/schema.sql
```
