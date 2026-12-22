// Motor de ligas y copas nacionales del Simulador Europa.
// Lo usan la web (navegador) y el robot (Node): mismo código, mismos números.
// Fuerza de cada equipo: Elo (escala de ClubElo, 400 puntos = 10 a 1) y, si hay cuotas de un partido, la probabilidad del mercado.

// ---------- utilidades
export function rng(seed) {                       // generador reproducible (mulberry32)
  let s = seed >>> 0 || 1;
  return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const gaussOf = R => () => Math.sqrt(-2 * Math.log(R() || 1e-12)) * Math.cos(2 * Math.PI * R());
function poisOf(R) {                              // Poisson por inversión (lambdas pequeñas)
  return l => { if (l <= 0) return 0; let k = 0, p = Math.exp(-l), s = p; const u = R(); while (u > s && k < 15) { k++; p *= l / k; s += p; } return k; };
}
const PM = 12;
function pmf(l) { const a = new Float64Array(PM); let v = Math.exp(-l); a[0] = v; for (let k = 1; k < PM; k++) { v *= l / k; a[k] = v; } return a; }
// 1X2 de dos Poisson
export function p3(lh, la) {
  const A = pmf(lh), B = pmf(la); let w = 0, d = 0, l = 0;
  for (let i = 0; i < PM; i++) for (let j = 0; j < PM; j++) { const p = A[i] * B[j]; if (i > j) w += p; else if (i === j) d += p; else l += p; }
  const s = w + d + l; return [w / s, d / s, l / s];
}
// marcador más probable dentro de un resultado (0 = local, 1 = empate, 2 = visitante)
export function bestScore(lh, la, o) {
  const A = pmf(lh), B = pmf(la); let best = null, bp = -1;
  for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) { const r = i > j ? 0 : i === j ? 1 : 2; if (r !== o) continue; const p = A[i] * B[j]; if (p > bp) { bp = p; best = [i, j]; } }
  return best;
}
// cuotas decimales -> probabilidades sin margen (método de la potencia, como la web de Europa)
export function devig(o) {
  if (!o || o.length !== 3 || o.some(x => !(x > 1))) return null;
  const inv = o.map(x => 1 / x); let lo = .3, hi = 4;
  for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (inv.reduce((s, v) => s + v ** m, 0) > 1) lo = m; else hi = m; }
  const p = inv.map(v => v ** ((lo + hi) / 2)), s = p.reduce((a, b) => a + b, 0); return p.map(v => v / s);
}
export const we = dr => 1 / (1 + 10 ** (-dr / 400));

// ---------- de Elo a goles esperados
// Se buscan las dos lambdas que dan la expectativa de victoria del Elo (W + X/2) con los goles medios de la liga.
const LC = new Map();
export function eloLam(dr, G = 2.6) {
  const key = Math.round(dr) + '|' + G; const c = LC.get(key); if (c) return c;
  const target = we(dr); let lo = -3, hi = 3;
  for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2, f = 1 / (1 + Math.exp(-m)), lh = G * f, la = G - lh, q = p3(lh, la); if (q[0] + q[1] / 2 < target) lo = m; else hi = m; }
  const f = 1 / (1 + Math.exp(-(lo + hi) / 2)), r = [G * f, G * (1 - f)]; LC.set(key, r); return r;
}
// lambdas que reproducen un 1X2 del mercado: el reparto fija quién es favorito y el total fija los empates
const OC = new Map();
export function oddsLam(p) {
  const key = p.map(v => v.toFixed(3)).join(); const c = OC.get(key); if (c) return c;
  const share = (G, t) => { let lo = -4, hi = 4; for (let k = 0; k < 36; k++) { const m = (lo + hi) / 2, f = 1 / (1 + Math.exp(-m)), q = p3(G * f, G * (1 - f)); if (q[0] / (q[0] + q[2]) < t) lo = m; else hi = m; } const f = 1 / (1 + Math.exp(-(lo + hi) / 2)); return [G * f, G * (1 - f)]; };
  const t = p[0] / (p[0] + p[2]); let lo = .8, hi = 5;
  for (let k = 0; k < 30; k++) { const G = (lo + hi) / 2, [a, b] = share(G, t), q = p3(a, b); if (q[1] > p[1]) lo = G; else hi = G; }
  const r = share((lo + hi) / 2, t); OC.set(key, r); return r;
}

// ---------- LIGA
// L = { teams:[{code,name,elo,ded}], fixtures:[{h,a,date,st:'pre'|'in'|'post',hg,ag,min,odds:[p1,px,p2]|null,oc}], rules, prm }
// ded = puntos de sanción; oc = última probabilidad del mercado antes de empezar (para los partidos en juego)
// rules = { ucl:4, uel:1, uecl:1, rel:3, relpo:0, tb:'h2h'|'gd'|'gdh2h', cupUel:true, decider:true si el título y el último puesto de descenso empatados a puntos se juegan en un desempate (Serie A) }
// extra = { pEps: probabilidad de plaza extra de Champions para el país, cup: {code: prob de ganar la copa} }
// L.prm puede cambiar los parámetros de una liga (por ejemplo sus goles por partido, G)
export const DEF_PRM = { N: 20000, sd: 45, K: 10, hfa: 40, G: 2.7 };
const prmOf = (L, p) => ({ ...DEF_PRM, ...(L.prm || {}), ...p });

export function prepLeague(L) {
  const n = L.teams.length, idx = Object.fromEntries(L.teams.map((t, i) => [t.code, i]));
  const fx = L.fixtures.map(f => ({ ...f, hi: idx[f.h], ai: idx[f.a] })).filter(f => f.hi != null && f.ai != null);
  fx.sort((x, y) => String(x.date).localeCompare(String(y.date)));
  const done = fx.filter(f => f.st === 'post'), pend = fx.filter(f => f.st !== 'post');
  return { n, idx, fx, done, pend };
}

// clasificación con desempates. P: puntos, GF, GA (Float64/Int arrays), H2P/H2G/H2N: n*n puntos, goles a favor y partidos de i contra j
// tb: 'h2h' = enfrentamiento directo y después diferencia de goles (LaLiga, Serie A); 'gdh2h' = diferencia de goles, directo y goles (Ligue 1);
// 'gd' = diferencia de goles, goles y directo (Premier, Bundesliga). El directo solo cuenta si ya se han jugado todos los partidos entre los empatados.
function rankTable(n, st, tb, R) {
  const { P, GF, GA, H2P, H2G, H2N } = st, o = [...Array(n).keys()], rnd = Array.from({ length: n }, () => R ? R() : 0);
  const gd = (a, b) => (GF[b] - GA[b]) - (GF[a] - GA[a]), gf = (a, b) => GF[b] - GF[a];
  const same = tb === 'h2h' ? (a, b) => P[a] === P[b] : tb === 'gdh2h' ? (a, b) => P[a] === P[b] && !gd(a, b) : (a, b) => P[a] === P[b] && !gd(a, b) && !gf(a, b);
  o.sort((a, b) => P[b] - P[a] || (tb === 'h2h' ? 0 : gd(a, b) || (tb === 'gdh2h' ? 0 : gf(a, b))));
  const out = []; let i = 0;
  while (i < n) {
    let j = i + 1; while (j < n && same(o[i], o[j])) j++;
    const g = o.slice(i, j);
    if (g.length > 1) {
      const mp = {}, mg = {}; let all = true;
      for (const a of g) { mp[a] = 0; mg[a] = 0; for (const b of g) if (a !== b) { if (H2N[a * n + b] < 2) all = false; mp[a] += H2P[a * n + b]; mg[a] += H2G[a * n + b] - H2G[b * n + a]; } }
      g.sort((a, b) => (all ? mp[b] - mp[a] || mg[b] - mg[a] : 0) || gd(a, b) || gf(a, b) || rnd[a] - rnd[b]);
    }
    out.push(...g); i = j;
  }
  return out;
}

function addRes(st, n, h, a, x, y) {
  const { P, GF, GA, H2P, H2G, H2N } = st;
  H2N[h * n + a]++; H2N[a * n + h]++;
  GF[h] += x; GA[h] += y; GF[a] += y; GA[a] += x; H2G[h * n + a] += x; H2G[a * n + h] += y;
  if (x > y) { P[h] += 3; H2P[h * n + a] += 3; } else if (x < y) { P[a] += 3; H2P[a * n + h] += 3; } else { P[h]++; P[a]++; H2P[h * n + a]++; H2P[a * n + h]++; }
}
function newState(n) { return { P: new Int32Array(n), GF: new Int32Array(n), GA: new Int32Array(n), H2P: new Int32Array(n * n), H2G: new Int32Array(n * n), H2N: new Int32Array(n * n) }; }
const dock = (L, st) => L.teams.forEach((t, i) => { if (t.ded) st.P[i] -= t.ded; });
function copyState(s) { return { P: s.P.slice(), GF: s.GF.slice(), GA: s.GA.slice(), H2P: s.H2P.slice(), H2G: s.H2G.slice(), H2N: s.H2N.slice() }; }

// clasificación actual (con los partidos terminados y, si live, los que van en juego con su marcador)
export function tableNow(L, live = true) {
  const { n, fx } = prepLeague(L), st = newState(n), pj = new Int32Array(n), W = new Int32Array(n), D = new Int32Array(n);
  for (const f of fx) { if (f.st === 'post' || (live && f.st === 'in')) { addRes(st, n, f.hi, f.ai, +f.hg, +f.ag); pj[f.hi]++; pj[f.ai]++; if (+f.hg > +f.ag) W[f.hi]++; else if (+f.hg < +f.ag) W[f.ai]++; else { D[f.hi]++; D[f.ai]++; } } }
  dock(L, st);
  const o = rankTable(n, st, L.rules.tb, null);
  return o.map((t, k) => ({ t, pos: k + 1, pj: pj[t], w: W[t], d: D[t], l: pj[t] - W[t] - D[t], pts: st.P[t], gf: st.GF[t], ga: st.GA[t] }));
}

// probabilidad de cada partido pendiente (sin ruido): cuotas si las hay, si no Elo
export function matchProbs(L, prm0 = {}) {
  const prm = prmOf(L, prm0);
  const { pend } = prepLeague(L), r = L.teams.map(t => t.elo);
  return pend.map(f => { const lam = f.odds ? oddsLam(f.odds) : eloLam(r[f.hi] - r[f.ai] + prm.hfa, prm.G), q = f.odds || p3(lam[0], lam[1]); return { h: f.h, a: f.a, date: f.date, p: q, src: f.odds ? 'cuotas' : 'Elo', lam }; });
}

// plazas europeas de una clasificación final (orden = índices de equipo). cupT = campeón de copa: índice, -1 si no es de esta liga
// (se queda él la plaza) o null si la copa no se simula (se supone que la gana uno que ya va a Europa y su plaza pasa al siguiente)
function europe(order, rules, eps, cupT) {
  const nU = rules.ucl + (eps ? 1 : 0), q = new Map();
  let k = 0;
  for (; k < nU; k++) q.set(order[k], 'ucl');
  for (let j = 0; j < rules.uel; j++, k++) q.set(order[k], 'uel');
  if (rules.cupUel) {
    if (cupT != null && !q.has(cupT)) { if (cupT >= 0) q.set(cupT, 'uel'); }
    else { while (k < order.length && q.has(order[k])) k++; if (k < order.length) q.set(order[k++], 'uel'); }
  }
  for (let j = 0; j < rules.uecl; j++) { while (k < order.length && q.has(order[k])) k++; if (k < order.length) q.set(order[k++], 'uecl'); }
  return q;
}

// Monte Carlo de la liga. opt.watch = cuántos partidos pendientes (los primeros) se siguen para «qué le conviene»
export function simLeague(L, extra = {}, prm0 = {}, opt = {}) {
  const prm = prmOf(L, prm0), { n, done, pend } = prepLeague(L), rules = L.rules;
  const R = rng(opt.seed || 12345), gauss = gaussOf(R), pois = poisOf(R);
  const base = newState(n);
  for (const f of done) addRes(base, n, f.hi, f.ai, +f.hg, +f.ag);
  dock(L, base);
  const r0 = L.teams.map(t => t.elo);
  const cupList = Object.entries(extra.cup || {}).map(([c, p]) => [L.teams.findIndex(t => t.code === c), p]);
  const pEps = extra.pEps || 0, N = prm.N, W = Math.min(opt.watch ?? 10, pend.length);
  const pos = new Float64Array(n * n), sP = new Float64Array(n), sGD = new Float64Array(n), sGF = new Float64Array(n);
  const Q = { ucl: new Float64Array(n), uel: new Float64Array(n), uecl: new Float64Array(n) };
  const MP = 3 * 2 * (n - 1) + 1, ptN = new Float64Array(MP), ptTop = new Float64Array(MP), ptSafe = new Float64Array(MP);   // por puntos finales: veces, veces en Champions y veces salvado
  const nSafe = n - rules.rel - (rules.po || 0);
  const TG = 5;                                                            // objetivos seguidos: campeón, Champions, Europa, descenso, salvación
  const cond = new Float64Array(W * 3 * n * TG), condN = new Float64Array(W * 3);
  const mw = new Float64Array(pend.length * 3);                            // resultado de cada partido pendiente en las simulaciones
  const live = pend.map(f => f.st === 'in' ? Math.min(90, +f.min || 0) : 0);
  const lamFix = pend.map(f => { const p = f.st === 'in' ? f.oc || f.odds : f.odds; return p ? oddsLam(p) : null; });
  const outc = new Int8Array(W);
  for (let s = 0; s < N; s++) {
    const st = copyState(base), r = r0.map(v => v + prm.sd * gauss());
    for (let m = 0; m < pend.length; m++) {
      const f = pend[m], h = f.hi, a = f.ai;
      let lam = lamFix[m] || eloLam(r[h] - r[a] + prm.hfa, prm.G);
      let x, y;
      if (f.st === 'in') { const rest = Math.max(0, 90 - live[m]) / 90; x = +f.hg + pois(lam[0] * rest); y = +f.ag + pois(lam[1] * rest); }
      else { x = pois(lam[0]); y = pois(lam[1]); }
      addRes(st, n, h, a, x, y);
      const o = x > y ? 0 : x === y ? 1 : 2; mw[m * 3 + o]++;
      if (m < W) outc[m] = o;
      if (prm.K && !lamFix[m]) { const sc = x > y ? 1 : x === y ? .5 : 0, g = Math.abs(x - y), gm = g <= 1 ? 1 : g === 2 ? 1.5 : (11 + g) / 8, dl = prm.K * gm * (sc - we(r[h] - r[a] + prm.hfa)); r[h] += dl; r[a] -= dl; }
    }
    const order = rankTable(n, st, rules.tb, R);
    if (rules.decider) for (const k of [0, n - rules.rel - 1]) {      // partido de desempate entre los dos primeros de los empatados
      const a = order[k], b = order[k + 1];
      if (st.P[a] === st.P[b] && R() >= we(r[a] - r[b])) { order[k] = b; order[k + 1] = a; }
    }
    const eps = R() < pEps;
    let cupT = null; if (cupList.length) { let u = R(); for (const [t, p] of cupList) { u -= p; if (u < 0) { cupT = t; break; } } }
    const eu = europe(order, rules, eps, cupT);
    const relFrom = n - rules.rel;
    for (let k = 0; k < n; k++) { const t = order[k]; pos[t * n + k]++; const p = Math.max(0, st.P[t]); ptN[p]++; if (k < rules.ucl) ptTop[p]++; if (k < nSafe) ptSafe[p]++; }
    for (let t = 0; t < n; t++) { sP[t] += st.P[t]; sGD[t] += st.GF[t] - st.GA[t]; sGF[t] += st.GF[t]; }
    for (const [t, z] of eu) Q[z][t]++;
    if (W) {
      const tg = new Uint8Array(n * TG);
      for (let k = 0; k < n; k++) { const t = order[k], z = eu.get(t); if (k === 0) tg[t * TG] = 1; if (z === 'ucl') tg[t * TG + 1] = 1; if (z) tg[t * TG + 2] = 1; if (k >= relFrom) tg[t * TG + 3] = 1; else tg[t * TG + 4] = 1; }
      for (let m = 0; m < W; m++) { const b = (m * 3 + outc[m]); condN[b]++; const off = b * n * TG; for (let i = 0; i < n * TG; i++) if (tg[i]) cond[off + i]++; }
    }
  }
  // resumen
  const T = L.teams.map((t, i) => {
    const ps = Array.from({ length: n }, (_, k) => pos[i * n + k] / N);
    let best = 0; ps.forEach((v, k) => { if (v > ps[best]) best = k; });
    return { code: t.code, xp: sP[i] / N, xgd: sGD[i] / N, xgf: sGF[i] / N, pos: ps, best: best + 1,
      champ: ps[0], ucl: Q.ucl[i] / N, uel: Q.uel[i] / N, uecl: Q.uecl[i] / N, eur: (Q.ucl[i] + Q.uel[i] + Q.uecl[i]) / N,
      rel: ps.slice(n - rules.rel).reduce((a, b) => a + b, 0), po: rules.po ? ps.slice(n - rules.rel - rules.po, n - rules.rel).reduce((a, b) => a + b, 0) : 0 };
  });
  // probabilidad de acabar en puesto de Champions o salvado con cada cifra de puntos (solo cifras con muestra suficiente)
  const thr = h => { const out = []; for (let p = 0; p < MP; p++) if (ptN[p] >= 200) out.push([p, Math.round(h[p] / ptN[p] * 1e4) / 1e4]); return out; };
  const watch = pend.slice(0, W).map((f, m) => {
    const by = [0, 1, 2].map(o => { const b = m * 3 + o, c = condN[b]; if (c < 200) return null; const off = b * n * TG; return L.teams.map((_, t) => Array.from({ length: TG }, (_, g) => cond[off + t * TG + g] / c)); });
    return { h: f.h, a: f.a, date: f.date, n: [0, 1, 2].map(o => condN[m * 3 + o] / N), by };
  });
  return { N, ts: Date.now(), teams: T, thr: { top: thr(ptTop), safe: thr(ptSafe) },
    mp: pend.map((f, m) => ({ h: f.h, a: f.a, p: [mw[m * 3] / N, mw[m * 3 + 1] / N, mw[m * 3 + 2] / N] })), watch, pEps, cup: extra.cup || null };
}

// diferencia entre el mejor y el peor resultado de un partido para un objetivo, solo si es mayor que el ruido de las simulaciones.
// v = probabilidad con cada resultado (o null), n = proporción de simulaciones con cada resultado, N = simulaciones, z = errores típicos exigidos
export function swingOf(v, n, N, z = 3) {
  const ok = [0, 1, 2].filter(o => v[o] != null); if (ok.length < 2) return 0;
  const hi = ok.reduce((a, b) => v[b] > v[a] ? b : a), lo = ok.reduce((a, b) => v[b] < v[a] ? b : a), se = o => Math.max(v[o] * (1 - v[o]), .001) / (n[o] * N);
  const d = v[hi] - v[lo]; return d > z * Math.sqrt(se(hi) + se(lo)) ? d : 0;
}

// importancia de cada partido seguido: cuánto mueve el objetivo (0 campeón, 1 Champions, 2 Europa, 3 descenso) de los equipos
export function decisive(S, g) {
  return S.watch.map(w => {
    const ok = w.by.map((b, o) => b ? o : -1).filter(o => o >= 0); if (ok.length < 2) return { ...w, swing: 0 };
    let best = 0, who = -1;
    for (let t = 0; t < S.teams.length; t++) { const d = swingOf(w.by.map(b => b && b[t][g]), w.n, S.N, 4); if (d > best) { best = d; who = t; } }
    return { ...w, swing: best, who };
  }).sort((a, b) => b.swing - a.swing);
}

// la tabla del resultado más probable: por semanas, gana el favorito salvo en los partidos más igualados, donde se pone empate
// (tantos empates como espera el modelo en esa semana, igual que «Rellenar con lo esperable» de la web de Europa)
export function likelyTable(L, prm0 = {}) {
  const prm = prmOf(L, prm0), mp = matchProbs(L, prm), wk = new Map();
  const weekOf = d => { const t = Date.parse(d); if (!isFinite(t)) return 'x'; const day = new Date(t - 3 * 864e5); return Math.floor(day.getTime() / (7 * 864e5)); };
  mp.forEach((m, i) => { const k = weekOf(m.date); if (!wk.has(k)) wk.set(k, []); wk.get(k).push(i); });
  const fill = new Array(mp.length);
  for (const ids of wk.values()) {
    const nd = Math.round(ids.reduce((s, i) => s + mp[i].p[1], 0));
    const ev = [...ids].sort((x, y) => Math.max(mp[x].p[0], mp[x].p[2]) - Math.max(mp[y].p[0], mp[y].p[2]));
    ev.forEach((i, k) => { const m = mp[i], o = k < nd ? 1 : m.p[0] >= m.p[2] ? 0 : 2; fill[i] = bestScore(m.lam[0], m.lam[1], o); });
  }
  const pendIdx = new Map(); let j = 0;
  const L2 = { ...L, fixtures: L.fixtures.map(f => f) };
  const { pend } = prepLeague(L);
  const key = f => f.h + '|' + f.a + '|' + f.date;
  pend.forEach((f, i) => pendIdx.set(key(f), i));
  L2.fixtures = L.fixtures.map(f => { const i = pendIdx.get(key(f)); if (i == null || f.st === 'post') return f; const s = fill[i]; return { ...f, st: 'post', hg: s[0], ag: s[1], likely: true }; });
  return { table: tableNow(L2, false), fill: pend.map((f, i) => ({ h: f.h, a: f.a, date: f.date, s: fill[i] })) };
}

// dificultad del calendario que queda: Elo medio de los rivales (con la ventaja de campo)
export function schedule(L, prm0 = {}) {
  const prm = prmOf(L, prm0), { n, pend } = prepLeague(L), r = L.teams.map(t => t.elo), s = new Float64Array(n), c = new Int32Array(n), xp = new Float64Array(n);
  for (const f of pend) {
    if (f.st === 'in') continue;
    s[f.hi] += r[f.ai] - prm.hfa / 2; s[f.ai] += r[f.hi] + prm.hfa / 2; c[f.hi]++; c[f.ai]++;
    const q = f.odds || p3(...eloLam(r[f.hi] - r[f.ai] + prm.hfa, prm.G)); xp[f.hi] += 3 * q[0] + q[1]; xp[f.ai] += 3 * q[2] + q[1];
  }
  return L.teams.map((t, i) => ({ code: t.code, left: c[i], opp: c[i] ? s[i] / c[i] : NaN, xpLeft: xp[i] }));
}

// ---------- COPA (eliminatorias: cuadro fijo o sorteo en cada ronda)
// C = { teams:[{code,name,elo,tier}], home:{gap,min}, rounds:[{name,legs:1|2,neutral,et,ties:[{h,a,hf,af,legs:[{hg,ag,st,min,pen:[x,y]|null,date,odds}], winner}]}] }
// Un lado sin equipo (h o a null) lo ocupa el ganador del cruce hf/af (índice) de la ronda anterior: cuadro fijo (Coppa Italia).
// Ronda sin cruces: se sortea. A partido único juega en casa el primero que sale, salvo que el otro sea de una categoría
// home.gap o más por debajo (y de categoría home.min o inferior): entonces juega en casa el de abajo.
// et = false: empate a los 90 (o en el global) va directo a penaltis, sin prórroga.
export function simCup(C, prm0 = {}, opt = {}) {
  const prm = { ...DEF_PRM, ...prm0 }, R = rng(opt.seed || 777), gauss = gaussOf(R), pois = poisOf(R);
  const n = C.teams.length, idx = Object.fromEntries(C.teams.map((t, i) => [t.code, i])), tier = C.teams.map(t => t.tier || 1), r0 = C.teams.map(t => t.elo);
  const hm = { gap: 1, min: 0, ...(C.home || {}) };
  const nr = C.rounds.length, N = prm.N;
  const known = t => idx[t.h] != null && idx[t.a] != null;
  // primera ronda que no está completa: desde ahí se simula
  let r1 = C.rounds.findIndex(rd => !rd.ties.length || rd.ties.some(t => !t.winner));
  if (r1 < 0) r1 = nr;
  const alive0 = r1 === 0 ? C.teams.map((_, i) => i) : C.rounds[r1 - 1].ties.map(t => idx[t.winner]).filter(x => x != null);
  const prevW0 = r1 === 0 ? [] : C.rounds[r1 - 1].ties.map(t => idx[t.winner]);
  const reach = new Float64Array(n * (nr + 1)), tieW = new Map();
  const game = (r, h, a, neutral, st) => {           // un partido; st = partido en juego o con cuotas
    let lam = st && st.odds && st.st !== 'in' ? oddsLam(st.odds) : eloLam(r[h] - r[a] + (neutral ? 0 : prm.hfa), prm.G);
    if (st && st.st === 'in') { const rest = Math.max(0, 90 - (+st.min || 0)) / 90; return [+st.hg + pois(lam[0] * rest), +st.ag + pois(lam[1] * rest), lam]; }
    return [pois(lam[0]), pois(lam[1]), lam];
  };
  const extraTime = (lam, x, y) => { const a = pois(lam[0] / 3), b = pois(lam[1] / 3); return [x + a, y + b]; };
  const pens = () => R() < .5;
  for (let s = 0; s < N; s++) {
    const r = r0.map(v => v + prm.sd * gauss());
    let alive = alive0.slice(), prevW = prevW0;
    for (const t of alive) reach[t * (nr + 1) + r1]++;
    for (let k = r1; k < nr; k++) {
      const rd = C.rounds[k], next = [], et = rd.et !== false;
      let pairs;
      if (rd.ties.length && rd.ties.every(t => (idx[t.h] != null || t.hf != null) && (idx[t.a] != null || t.af != null)))
        pairs = rd.ties.map((t, i) => ({ h: idx[t.h] ?? prevW[t.hf], a: idx[t.a] ?? prevW[t.af], t, i }));
      else { // sorteo
        const pool = alive.slice(); for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
        pairs = []; for (let i = 0; i + 1 < pool.length; i += 2) { let h = pool[i], a = pool[i + 1]; if (rd.legs === 1 && !rd.neutral && tier[a] - tier[h] >= hm.gap && tier[a] >= hm.min) [h, a] = [a, h]; pairs.push({ h, a, t: null }); }
        if (pool.length % 2) next.push(pool[pool.length - 1]);
      }
      const W = [];
      for (const { h, a, t, i } of pairs) {
        let w;
        const lg = t && known(t) ? t.legs : [];        // los partidos de ESPN solo valen si el cruce ya tiene sus dos equipos
        if (t && t.winner) w = idx[t.winner];
        else if (rd.legs === 2) {
          const L1 = lg[0] && lg[0].st === 'post' ? [+lg[0].hg, +lg[0].ag] : game(r, h, a, false, lg[0]);
          const l2 = lg[1];
          let [y2, x2, lam] = l2 && l2.st === 'post' ? [+l2.hg, +l2.ag, null] : game(r, a, h, rd.neutral, l2); // vuelta en casa del visitante de la ida
          let A = L1[0] + x2, B = L1[1] + y2;
          if (A === B) {
            if (l2 && l2.st === 'post') w = l2.pen ? (l2.pen[0] > l2.pen[1] ? a : h) : (R() < .5 ? h : a);
            else if (et) { const [p, q] = extraTime(lam, y2, x2); A = L1[0] + q; B = L1[1] + p; w = A > B ? h : A < B ? a : (pens() ? h : a); }
            else w = pens() ? h : a;
          }
          else w = A > B ? h : a;
        } else {
          const l = lg[0];
          let [x, y, lam] = game(r, h, a, rd.neutral, l);
          if (x === y && et) { [x, y] = extraTime(lam, x, y); }
          w = x > y ? h : x < y ? a : (pens() ? h : a);
        }
        next.push(w); if (t) W[i] = w;
        if (t) { const key = k + ':' + i; tieW.set(key, (tieW.get(key) || 0) + (w === h ? 1 : 0)); }
      }
      alive = next; prevW = W;
      for (const t of alive) reach[t * (nr + 1) + k + 1]++;
    }
  }
  const inRound = k => new Set(C.rounds[k].ties.flatMap(t => [idx[t.h], idx[t.a]]));
  const past = Array.from({ length: r1 }, (_, k) => inRound(k));
  const teams = C.teams.map((t, i) => ({ code: t.code, reach: Array.from({ length: nr + 1 }, (_, k) => k < r1 ? (past[k].has(i) ? 1 : 0) : reach[i * (nr + 1) + k] / N) }));
  const ties = []; for (const [k, v] of tieW) { const [rk, i] = k.split(':').map(Number), t = C.rounds[rk].ties[i]; ties.push({ round: rk, i, h: t.h, a: t.a, ph: v / N }); }
  return { N, r1, teams, ties, champ: Object.fromEntries(teams.map(t => [t.code, t.reach[nr]]).filter(x => x[1] > 0)) };
}

// ---------- Elo propio (respaldo si no se puede leer ClubElo)
// Cada equipo empieza la temporada con el Elo que traía de las cuatro anteriores (robot/elo-base.json) y se mueve con cada partido.
// Con cuotas de cierre (g.p), manda el mercado: el Elo se acerca un 30% (m) a la diferencia que daban las casas y el resultado cuenta poco (Kp).
// Sin cuotas, se mueve solo por el resultado (K). Parámetros elegidos con las cinco ligas de 2023-24 y 2024-25 y comprobados con las dos siguientes.
export const ELO_PRM = { K: 18, Kp: 4, m: .3, hfa: 40, carry: 1 };
export const oddsDiff = p => { const e = Math.min(.97, Math.max(.03, p[0] + p[1] / 2)); return 400 * Math.log10(e / (1 - e)); };   // diferencia de Elo (con campo) que dan unas cuotas
export function eloStep(r, g) {                   // un partido: mueve r[g.h] y r[g.a]
  const x = +g.hg, y = +g.ag, sc = x > y ? 1 : x === y ? .5 : 0, gm = .95 * Math.sqrt(Math.max(1, Math.abs(x - y)));
  const d = r[g.h] - r[g.a] + (g.neutral ? 0 : ELO_PRM.hfa), dl = (g.p ? ELO_PRM.Kp : ELO_PRM.K) * gm * (sc - we(d)) + (g.p ? ELO_PRM.m * (oddsDiff(g.p) - d) : 0); r[g.h] += dl; r[g.a] -= dl;
}
export function ownElo(start, games) {
  const r = { ...start };
  for (const g of [...games].sort((x, y) => String(x.date).localeCompare(String(y.date)))) if (r[g.h] != null && r[g.a] != null) eloStep(r, g);
  return r;
}

// ---------- Elo corregido por el mercado (como en la web de Europa)
// Cada partido con cuotas da una diferencia de Elo «del mercado». Se busca el Elo que mejor cuadra a la vez con el Elo base
// (desviación sdElo) y con esas diferencias (desviación sdMkt): ajuste bayesiano, el mercado pesa más cuanto más dudoso es el Elo.
export function marketElo(elo, games, { hfa = DEF_PRM.hfa, sdElo = 40, sdMkt = 45 } = {}) {
  const r = { ...elo }, gs = games.filter(g => g.p && r[g.h] != null && r[g.a] != null).map(g => {
    return { ...g, w: 1 / sdMkt ** 2, d: oddsDiff(g.p) - (g.neutral ? 0 : hfa) };
  });
  if (!gs.length) return { elo: r, n: 0 };
  const we1 = 1 / sdElo ** 2;
  for (let it = 0; it < 200; it++) {             // Gauss-Seidel sobre el sistema lineal
    for (const k in r) {
      let num = we1 * elo[k], den = we1;
      for (const g of gs) { if (g.h === k) { num += g.w * (r[g.a] + g.d); den += g.w; } else if (g.a === k) { num += g.w * (r[g.h] - g.d); den += g.w; } }
      r[k] = num / den;
    }
  }
  for (const k in r) r[k] = Math.round(r[k]);
  return { elo: r, n: gs.length };
}
