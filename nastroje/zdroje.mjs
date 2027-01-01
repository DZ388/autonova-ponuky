// Vyrobí cina/zdroje.json a skoda/zdroje.json: z ktorých súborov na weboch značiek sú cenníky v cenniky.json.
// Tlačidlo „Aktualizovať cenníky“ podľa toho pozná, čo je nové. Spusti po každej zmene cenniky.json.
// Použitie: node nastroje/zdroje.mjs state.json PRIECINOK_S_PDFJS   (npm i pdfjs-dist@4), potrebuje curl
// state.json = stav týždennej kontroly. Ak je na webe súbor, ktorý v ňom nie je spracovaný, skript skončí chybou.
import fs from 'fs'; import os from 'os'; import path from 'path'; import { createHash } from 'crypto'; import { execFile } from 'child_process'; import { promisify } from 'util'; import { fileURLToPath, pathToFileURL } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'zdroje-')), [statePath, npm] = process.argv.slice(2), run = promisify(execFile);
const mod = async (f, uprav = s => s) => { const p = path.join(TMP, path.basename(f).replace('.js', '.mjs')); fs.writeFileSync(p, uprav(fs.readFileSync(path.join(ROOT, f), 'utf8'))); return import(pathToFileURL(p).href); };
const pdfjsUrl = pathToFileURL(path.resolve(npm, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href, pdfjs = await import(pdfjsUrl);
const { WEBY, najdi, naraz } = await mod('spolocne/weby.js'), { pdfText } = await mod('cina/extract.js', s => s.replace('./lib/pdf.min.js', pdfjsUrl).replace(/^pdfjs\.GlobalWorkerOptions.*$/m, ''));
const curl = (...a) => run('curl', ['-sSfL', '--retry', '4', '--retry-all-errors', '--retry-delay', '1', '-m', '60', ...a], { maxBuffer: 5e7, encoding: 'buffer' }).then(r => r.stdout);
const state = JSON.parse(fs.readFileSync(statePath, 'utf8')), chyby = [];
for (const app of ['cina', 'skoda']) {
  const lists = JSON.parse(fs.readFileSync(path.join(ROOT, app, 'cenniky.json'), 'utf8')).lists, subory = new Map();
  await Promise.all(WEBY[app].map(async w => { for (const [k, f] of await najdi(w, async u => (await curl(u)).toString())) subory.set(k, f); }));
  await naraz(5, [...subory], async ([k, f]) => {
    const h = path.join(TMP, 'h' + createHash('md5').update(k).digest('hex')), b = await curl('-D', h, f.url), sha = createHash('sha256').update(b).digest('hex');
    if (state[k]?.sha !== sha) return chyby.push(`${k}: na webe je iný súbor, ako je spracovaný`);
    Object.assign(f, { sha, dlzka: b.length, lm: fs.readFileSync(h, 'utf8').match(/^last-modified: *(.*?)\r?$/gim)?.pop().replace(/^[^:]*: */, '').trim() || '' });
    if (app === 'cina') f.text = await pdfText(await pdfjs.getDocument({ data: new Uint8Array(b), isEvalSupported: false, verbosity: 0 }).promise);
  });
  const out = {};
  for (const l of lists) {
    if (l.replacedBy) continue;
    const moje = id => Object.keys(state).filter(k => state[k].list === id && subory.has(k)); let ks = moje(l.id).sort((a, b) => /datasheet|technickeudaje/.test(a) - /datasheet|technickeudaje/.test(b));
    // Extra a First Edition nemajú vlastné technické údaje, platia údaje základného modelu.
    if (app === 'skoda' && ks.length === 1) { const z = l.id.replace(/-(extra|first-edition)(?=-\d{4}-|$)/, ''), zl = z !== l.id && lists.find(x => !x.replacedBy && x.id.replace(/-\d{4}-\d\d-\d\d$/, '') === z.replace(/-\d{4}-\d\d-\d\d$/, '')); if (zl) ks.push(...moje(zl.id).filter(k => /technickeudaje/.test(k))); }
    if (!ks.length) { console.warn('bez súboru na webe:', l.id); continue; }
    out[l.id] = ks.map(k => { const f = subory.get(k); return app === 'cina' ? { k, url: f.url, strana: f.strany[0] || '', sha: f.sha, dlzka: f.dlzka, lm: f.lm, text: f.text } : { k, url: f.url, sha: f.sha }; });
  }
  if (!chyby.length) { fs.writeFileSync(path.join(ROOT, app, 'zdroje.json'), JSON.stringify({ lists: out })); console.log(app, Object.keys(out).length, 'cenníkov,', subory.size, 'súborov'); }
}
fs.rmSync(TMP, { recursive: true }); if (chyby.length) { console.error(chyby.join('\n')); process.exit(1); }
