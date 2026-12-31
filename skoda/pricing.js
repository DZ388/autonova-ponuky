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

/** Zľavy z formulára: percentá aj sumy sa rátajú z cenníkovej ceny s príplatkami, nikdy nie jedna z druhej. Prázdny riadok sa preskočí. */
function discountList(list, total) {
  const items = [];
  for (const d of list) {
    const name = String(d.name ?? '').trim(), value = String(d.value ?? '').trim(); if (!value) continue;
    const label = name || 'Zľava', p = d.type === 'pct' ? parsePct(value) : null, c = d.type === 'pct' ? (p == null ? null : Math.round(total * p / 100)) : parseEur(value);
    if (c == null || (p != null && p > 100)) return { error: d.type === 'pct' ? `${label}: zľava musí byť číslo od 0 do 100 %.` : `${label}: toto nie je platná suma. Napíš napríklad 500 alebo 499,90.` };
    if (c > 0) items.push({ name, cents: c, pct: p });
  }
  return { items };
}
/**
 * lines: [{name, cents|null}] vrátane základnej ceny. discounts: [{name, type: 'eur'|'pct', value}], všetky sa sčítajú.
 * final: nepovinná dohodnutá cena; rozdiel oproti zľavám sa doplní ako ďalšia zľava.
 */
export function compute({ lines, discounts = [], final = '', vat = 23 }) {
  const missing = lines.filter(l => l.cents == null).map(l => l.name);
  if (missing.length) return { missing };
  const total = lines.reduce((s, l) => s + l.cents, 0), { items, error } = discountList(discounts, total);
  if (error) return { total, error };
  const after = total - items.reduce((s, d) => s + d.cents, 0); let end = after;
  if (after <= 0) return { total, error: `Zľavy spolu (${eur(total - after)}) sú vyššie ako cenníková cena s príplatkami.` };
  if (final.trim()) {
    end = parseEur(final);
    if (end == null) return { total, error: 'Výsledná cena nie je platná suma. Napíš napríklad 26 500 alebo 26 500,50.' };
    if (end > after) return { total, error: `Výsledná cena je vyššia ako cena po zľavách (${eur(after)}).` };
    if (end <= 0) return { total, error: 'Výsledná cena musí byť vyššia ako 0 €.' };
    if (end < after) items.push({ name: items.length ? 'Ďalšia zľava' : '', cents: after - end, pct: null });
  }
  const net = Math.round(end * 100 / (100 + vat)), discount = total - end;
  return { total, items, after, final: end, discount, pct: discount / total * 100, net, vatAmount: end - net };
}
