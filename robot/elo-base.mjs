// Calcula robot/elo-base.json: el Elo con el que cada equipo de Primera y Segunda de los cinco países empieza la temporada.
// Sale de los resultados de las cuatro temporadas anteriores (ESPN), con los mismos parámetros que el Elo propio del motor.
// Se ejecuta a mano una vez al año, en agosto, con los equipos de la temporada nueva ya en ESPN: node robot/elo-base.mjs 2026
import fs from 'node:fs';
import { eloStep, ELO_PRM } from '../web/nac/motor.js';

const Y = +(process.argv[2] || new Date().getFullYear()), YEARS = [Y - 4, Y - 3, Y - 2, Y - 1, Y];
const API = 'https://site.api.espn.com/apis/', COUNTRIES = ['esp', 'eng', 'ita', 'ger', 'fra'];
const START = { 1: 1700, 2: 1490 };   // media de cada categoría al empezar la historia

async function getJ(u) {
  for (let k = 0; ; k++) {
    try { const r = await fetch(u); if (!r.ok) throw new Error(r.status + ' ' + u); return await r.json(); }
    catch (e) { if (k >= 3) throw e; await new Promise(z => setTimeout(z, 1000)); }
  }
}
const teams = {}, jobs = [], games = new Map();
await Promise.all(COUNTRIES.flatMap(c => [1, 2].flatMap(d => YEARS.map(async y => {
  const j = await getJ(`${API}v2/sports/soccer/${c}.${d}/standings?season=${y}`);
  const ids = (j.children || []).flatMap(g => g.standings.entries).map(e => ({ id: e.team.id, name: e.team.displayName }));
  if (!ids.length) throw new Error(`Sin equipos: ${c}.${d} ${y}`);
  teams[`${y}|${c}|${d}`] = ids;
  if (y < Y) for (const t of ids) jobs.push([c, d, y, t.id]);
}))));
let i = 0;
await Promise.all(Array.from({ length: 10 }, async () => {
  while (i < jobs.length) {
    const [c, d, y, t] = jobs[i++], j = await getJ(`${API}site/v2/sports/soccer/${c}.${d}/teams/${t}/schedule?season=${y}`);
    for (const e of j.events || []) {
      const m = e.competitions[0]; if (!m.status?.type?.completed) continue;
      const H = m.competitors.find(x => x.homeAway === 'home'), A = m.competitors.find(x => x.homeAway === 'away');
      if (H.score == null || A.score == null) continue;
      games.set(e.id, { y, date: e.date, h: H.team.id, a: A.team.id, hg: +H.score.value, ag: +A.score.value });
    }
  }
}));
const r = {}, names = {}, gs = [...games.values()].sort((a, b) => a.date.localeCompare(b.date));
for (const y of YEARS) {
  // al empezar cada temporada, un 10% de vuelta a la media de su categoría
  for (const c of COUNTRIES) for (const d of [1, 2]) for (const t of teams[`${y}|${c}|${d}`]) { r[t.id] = r[t.id] == null ? START[d] : START[d] * (1 - ELO_PRM.carry) + ELO_PRM.carry * r[t.id]; names[t.id] = t.name; }
  if (y < Y) for (const g of gs) if (g.y === y) eloStep(r, g);
}
const now = new Set(COUNTRIES.flatMap(c => [1, 2].flatMap(d => teams[`${Y}|${c}|${d}`].map(t => t.id))));
const out = Object.fromEntries([...now].sort((a, b) => r[b] - r[a]).map(id => [id, [Math.round(r[id]), names[id]]]));
const rows = Object.entries(out).map(([id, v]) => `  ${JSON.stringify('t' + id)}: ${JSON.stringify(v)}`);
fs.writeFileSync(new URL('./elo-base.json', import.meta.url), `{\n  "season": ${Y},\n${rows.join(',\n')}\n}\n`);
console.log(`${gs.length} partidos, ${now.size} equipos`);
