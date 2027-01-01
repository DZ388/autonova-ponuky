// Kde sú na weboch značiek PDF cenníky. Používa appka (aktualizacia.js) aj nastroje/zdroje.mjs, aby hľadali rovnako.
export const WEBY = {
  cina: [
    { id: 'dongfeng', meno: 'Dongfeng', koren: 'https://dfmotor.sk/', starty: ['https://dfmotor.sk/modely/', 'https://dfmotor.sk/cenniky-a-katalogy/'], aspon: 8 },
    { id: 'forthing', meno: 'Forthing', koren: 'https://forthing-slovensko.sk/', starty: ['https://forthing-slovensko.sk/modely/'], aspon: 8 },
    { id: 'hongqi', meno: 'Hongqi', koren: 'https://www.hongqi-slovensko.sk/', starty: ['https://www.hongqi-slovensko.sk/modely/'], aspon: 12 },
  ],
  skoda: [{ id: 'skoda', meno: 'Škoda', koren: 'https://webapps.skoda-auto.sk/Cenniky-a-katalogy/', starty: ['https://webapps.skoda-auto.sk/Cenniky-a-katalogy/_index.php'], aspon: 20 }],
};
const MIMO = /brozur|katalog[^/]*\.pdf|zaruc|cookies|gdpr/i;
/** Podstránky, na ktorých cenníky nebývajú. */
const INE = /\.\w{2,5}(\?|$)|wp-|feed|\?|author|cookies|ochrana|o-nas|o-hongqi|podnet|predajcov|predajcom|skladove|testovacia|tlacove|mediach|zarucne|novinky/i;
const ENT = s => s.replace(/&amp;|&#0?38;/g, '&').replace(/&quot;/g, '"');
const odkazy = (base, t) => [...new Set([...t.matchAll(/(?:href|data-href|data-url)\s*=\s*["']([^"']+)/gi)].map(m => { try { return new URL(ENT(m[1]).trim(), base).href.split('#')[0]; } catch { return ''; } }).filter(Boolean))];
const jePdf = (w, u) => /\.pdf(\?|$)/i.test(u) && u.startsWith(w.koren) && !MIMO.test(u) && (w.id !== 'skoda' || /_(cennik|technickeudaje)\.pdf/i.test(u));
export const kluc = (web, u) => `${web}/${u.includes('datasheet') ? 'datasheet-' : ''}${decodeURIComponent(u.split('?')[0].split('/').pop()).toLowerCase()}`;
/** Spustí f na všetkých položkách, naraz najviac n. */
export async function naraz(n, a, f) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < a.length) await f(a[i++]); })); }

/** Všetky cenníky jedného webu: Map kľúč → { url, strany }. Keď niečo nesedí, vyhodí chybu; neúplný zoznam nikdy nevráti. */
export async function najdi(web, text, krok = () => { }) {
  const out = new Map(), pod = new Set();
  const pridaj = (t, strana, start) => { for (const u of odkazy(strana, t)) if (jePdf(web, u)) { const k = kluc(web.id, u), z = out.get(k) || { url: u, strany: [] }; if (!start) z.strany.push(strana); out.set(k, z); } };
  for (const s of web.starty) {
    const t = await text(s); pridaj(t, s, true);
    if (web.id !== 'skoda') for (const u of odkazy(s, t)) { const c = u.slice(web.koren.length).replace(/\/$/, ''); if (c && u.startsWith(web.koren) && !INE.test(c) && !web.starty.includes(`${web.koren}${c}/`)) pod.add(`${web.koren}${c}/`); }
  }
  let n = 0; await naraz(4, [...pod].sort(), async u => { pridaj(await text(u), u); krok(++n / pod.size); });
  if (out.size < web.aspon) throw new Error(`${web.meno}: len ${out.size} PDF, čakám aspoň ${web.aspon}`);
  return out;
}
