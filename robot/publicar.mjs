// Publica la carpeta web/ en Bunny Storage y vacía la caché de la CDN para que todos vean la versión nueva.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const ZONE = process.env.BUNNY_ZONE || 'simulador-europa';
const HOST = process.env.BUNNY_HOST || 'storage.bunnycdn.com';
const PULL = process.env.BUNNY_PULLZONE_ID || '7206204';
const SKEY = process.env.BUNNY_STORAGE_KEY, AKEY = process.env.BUNNY_API_KEY;
if (!SKEY) throw new Error('Falta el secreto BUNNY_STORAGE_KEY');

const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
  if (e.name.startsWith('.')) continue;
  const p = path.join(d, e.name); e.isDirectory() ? walk(p) : files.push(path.relative(ROOT, p).split(path.sep).join('/'));
} })(ROOT);

// nacional.html importa el motor con su versión en la dirección: así un navegador que guarde el motor viejo no lo mezcla con la página nueva
const read = f => fs.readFileSync(path.join(ROOT, f)), motorV = crypto.createHash('sha1').update(read('nac/motor.js')).digest('hex').slice(0, 10);
const body = f => {
  if (f !== 'nacional.html') return read(f);
  const a = "'./nac/motor.js'", h = read(f).toString('utf8'); if (!h.includes(a)) throw new Error('nacional.html ya no importa ' + a);
  return Buffer.from(h.replace(a, `'./nac/motor.js?v=${motorV}'`));
};
// el motor antes que la página que lo usa
files.sort((a, b) => (b === 'nac/motor.js') - (a === 'nac/motor.js') || (a === 'nacional.html') - (b === 'nacional.html'));

let n = 0;
const queue = [...files];
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let f; (f = queue.shift());) {
    for (let k = 0; ; k++) {
      const r = await fetch(`https://${HOST}/${ZONE}/${f}`, { method: 'PUT', headers: { AccessKey: SKEY }, body: body(f) });
      if (r.ok) { n++; break; }
      if (k === 2) throw new Error(`No pude subir ${f}: ${r.status}`);
      await new Promise(z => setTimeout(z, 2000));
    }
  }
}));
console.log(`Subidos ${n} archivos de web/`);
if (AKEY) {
  const r = await fetch(`https://api.bunny.net/pullzone/${PULL}/purgeCache`, { method: 'POST', headers: { AccessKey: AKEY } });
  console.log('Caché vaciada:', r.status);
  if (!r.ok) throw new Error('No pude vaciar la caché: ' + r.status);
} else console.log('Sin BUNNY_API_KEY: vacía la caché a mano en Bunny (Borrar caché).');
