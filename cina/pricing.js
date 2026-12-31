// Čisté výpočty. Všetko v celých centoch, aby nevznikali chyby zaokrúhľovania.
const NB = '\u00a0';

/** "26 500,50", "26500.5", "1.200" -> centy; null, keď to nie je suma. */
export function parseEur(text) {
  let s = String(text ?? '').replace(/€|eur/gi, '').replace(/[\s\u00a0\u202f]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}
export function parsePct(text) {
  const s = String(text ?? '').replace(/[\s\u00a0%]/g, '').replace(',', '.');
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}
const group = n => String(n).replace(/\B(?=(\d{3})+$)/g, NB);
export function eur(cents) {
  const a = Math.abs(cents);
  return (cents < 0 ? '−' : '') + group(Math.floor(a / 100)) + ',' + String(a % 100).padStart(2, '0') + NB + '€';
}
/** Do políčka formulára, bez znaku meny. */
export const eurInput = c => c == null ? '' : (c % 100 ? eur(c) : group(c / 100)).replace(NB + '€', '').replaceAll(NB, ' ');
export const pct = p => (Math.round(p * 10) / 10).toFixed(1).replace('.', ',') + NB + '%';

/** Percentá presne tak, ako boli zadané (najviac 2 desatinné miesta). */
export const pctExact = p => String(Math.round(p * 100) / 100).replace('.', ',') + NB + '%';

/**
 * lines: [{name, cents|null}] vrátane základnej ceny.
 * discounts: [{name, type: 'eur'|'pct', value: text z formulára}], ľubovoľný počet.
 * final: text nepovinnej výslednej ceny; rozdiel oproti zľavám sa pridá ako ďalšia zľava.
 * Každá zľava sa počíta z cenníkovej ceny s príplatkami, zľavy sa sčítavajú, nikdy nie jedna z druhej.
 */
export function compute({ lines, discounts = [], final: want = '', vat = 23 }) {
  const missing = lines.filter(l => l.cents == null).map(l => l.name);
  if (missing.length) return { missing };
  const total = lines.reduce((s, l) => s + l.cents, 0), list = [];
  for (const [i, d] of discounts.entries()) {
    const name = (d.name || '').trim(), value = String(d.value ?? '').trim();
    if (!name && !value) continue;
    const label = name ? `„${name}“` : `č. ${i + 1}`;
    if (!value) return { total, bad: i, error: `Doplň výšku zľavy ${label}.` };
    const n = d.type === 'pct' ? parsePct(value) : parseEur(value);
    if (n == null || (d.type === 'pct' && n > 100)) return { total, bad: i, error: d.type === 'pct' ? `Zľava ${label} musí byť číslo od 0 do 100 %.` : `Zľava ${label} nie je platná suma. Napíš napríklad 500 alebo 500,50.` };
    const cents = d.type === 'pct' ? Math.round(total * n / 100) : n;
    if (cents) list.push({ name, cents, pct: d.type === 'pct' ? n : null });
  }
  const after = total - list.reduce((s, d) => s + d.cents, 0); let final = after;
  if (String(want ?? '').trim()) {
    final = parseEur(want);
    if (final == null) return { total, bad: 'final', error: 'Výsledná cena nie je platná suma. Napíš napríklad 26 500 alebo 26 500,50.' };
    if (final > after) return { total, bad: 'final', error: list.length ? `Výsledná cena je vyššia ako cena po zľavách (${eur(after)}). Uber niektorú zľavu alebo výslednú cenu zmaž.` : `Výsledná cena je vyššia ako cenníková cena s príplatkami (${eur(total)}).` };
    if (final < after) list.push({ name: list.length ? 'Ďalšia zľava' : '', cents: after - final, pct: null });
  }
  if (final <= 0) return { total, bad: list.length ? 0 : 'final', error: 'Výsledná cena musí byť vyššia ako 0 €.' };
  const net = Math.round(final * 100 / (100 + vat)), discount = total - final;
  return { total, final, discount, pct: discount / total * 100, net, vatAmount: final - net, discounts: list.map(d => ({ ...d, name: d.name || (list.length > 1 ? 'Zľava' : 'Zľava z cenníkovej ceny') })) };
}
/** Riadky zliav do ponuky: [text, suma v centoch, tučne]. Staré ponuky bez zoznamu zliav ostávajú ako boli. */
export function discountRows(q) {
  if (!q.discount) return [];
  const a = q.discounts || [];
  if (!a.length) return [[`Zľava z cenníkovej ceny (${pct(q.pct)})`, q.discount]];
  if (a.length === 1) return [[`${a[0].name} (${a[0].pct == null ? pct(q.pct) : pctExact(a[0].pct)})`, a[0].cents]];
  return [...a.map(d => [d.pct == null ? d.name : `${d.name} (${pctExact(d.pct)})`, d.cents]), [`Zľavy spolu (${pct(q.pct)})`, q.discount, true]];
}
