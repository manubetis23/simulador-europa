# Simulador Europa

Web: https://www.simuladoreuropa.com (alojada en Bunny: Storage «simulador-europa» + Pull zone «simuladoreuropa»).

## Qué hay aquí

- `web/`: la web tal cual se publica (index.html, escudos, iconos).
- `robot/robot.mjs`: el robot. En cada vuelta:
  1. Lee ESPN (resultados y minuto) y The Odds API (cuotas de muchas casas) con el mismo código que la web (bloque WF de `web/index.html`).
  2. Si algo cambió, abre la web en un Chrome sin pantalla en «modo robot» (`?robot=1`) y calcula todas las simulaciones: cada equipo de Champions, Europa League y Conference y la página de plazas extra.
  3. Sube `datos/sim-*.json` y después `datos/feed.json` a Bunny Storage.
- `robot/nacional.mjs` y `web/nac/motor.js`: ligas nacionales y Copa del Rey (`web/nacional.html`). El motor es el mismo en la web y en el robot.
- `robot/elo-base.json`: Elo de cada equipo al empezar la temporada, sacado de los resultados y las cuotas de cierre de las cuatro anteriores (`robot/cuotas.mjs`, football-data.co.uk). Hay que rehacerlo cada agosto: `node robot/elo-base.mjs 2027`.
- `robot/publicar.mjs`: sube `web/` a Bunny y vacía la caché.

Cada competición abre en una portada general (`#ucl`, `#uel`, `#uecl`): clasificación esperada por simulaciones y por resultado más probable, partidos de la jornada con goles esperados y camino a la final para los 36 (top 24, octavos, cuartos, semis, final y campeón; el robot lo guarda como `ko` en `sim-<comp>.json`, con la misma simulación de la fase liga, y sin robot se calcula en el navegador). La vista de un equipo está en `#<comp>/<equipo>` y también trae su camino a la final y dónde termina.

La web lee `datos/feed.json` y las simulaciones ya hechas y las enseña al instante. Solo calcula en el navegador si el visitante usa la calculadora o cambia ajustes, resultados o cuotas a mano (esas combinaciones son infinitas y no se pueden dejar hechas). Si el robot lleva más de 45 min sin publicar, la web vuelve sola a leer ESPN y simular en el navegador.

## Cuándo corre

- `Robot (datos y simulaciones)`: cada 15 min. Con partidos en juego repite durante 14 min, una vuelta cada 90 s.
- `Publicar la web`: cada vez que cambia algo en `web/` en la rama main (simula con la versión nueva y la publica).
- Las dos se pueden lanzar a mano en la pestaña Actions → Run workflow.

## Créditos de The Odds API (500 al mes, se renuevan el día 1)

Cada consulta de cuotas gasta 1 crédito por competición. El robot pregunta antes cuántos quedan (esa consulta es gratis) y reparte:

| Quedan | Qué hace |
|---|---|
| más de 120 | cuotas en directo cada 15 min, previas cada 12 h si hay partidos en 3 días, si no cada 3 días |
| 61-120 | en directo cada 30 min |
| 21-60 | solo cuotas previas |
| 20 o menos | ninguna consulta hasta que se renueven (la web sigue con las cuotas de DraftKings vía ESPN) |

Gasto estimado en enero (dos jornadas de Champions y Europa League): unos 150 créditos.

## Secretos (Settings → Secrets and variables → Actions)

- `ODDS_API_KEY`: clave de The Odds API.
- `BUNNY_STORAGE_KEY`: contraseña de la storage zone (FTP y acceso a API).
- `BUNNY_API_KEY`: clave de la cuenta de Bunny (para vaciar la caché al publicar).
