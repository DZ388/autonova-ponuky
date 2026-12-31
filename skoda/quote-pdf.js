// Pevná šablóna ponuky (A4). Rozmery sú podľa schváleného vzoru vzor-cenovej-ponuky-MAGE-E3.pdf.
import { eur, pct } from './pricing.js';
const BLUE = '#1f3566', INK = '#1d2329', GREY = '#59636d', LIGHT = '#66707a', LINE = '#e1e5e9';
const L = 17, R = 193, W = R - L, BOTTOM = 277, PT = 0.3528;
let fonts;
const loadFonts = () => fonts ??= Promise.all(['Regular', 'Medium', 'SemiBold', 'Bold'].map(async w => {
  const r = await fetch(new URL(`./fonts/Inter-${w}.ttf`, import.meta.url));
  if (!r.ok) { fonts = null; throw new Error('font'); }
  const b = new Uint8Array(await r.arrayBuffer()); let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return [w, btoa(s)];
}));
const clean = s => String(s ?? '').normalize('NFC').replace(/[\uff01-\uff5e]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  .replace(/\u202f/g, '\u00a0').replace(/[^\n\u0020-\u017f\u0370-\u052f\u1e00-\u1eff\u2010-\u2026\u20ac\u2030\u2032\u2033\u2122\u2212\u2082\u2264\u2265]/g, '');
export const skDate = iso => iso ? iso.split('-').reverse().map(Number).join('.\u00a0') : '';

/** q je úplný obsah ponuky; rovnaké q dá vždy rovnaké PDF. */
export async function buildPdf(q, images = {}, NAVY = BLUE) {
  const F = await loadFonts();
  const d = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', compress: true });
  for (const [w, b] of F) { d.addFileToVFS(`${w}.ttf`, b); d.addFont(`${w}.ttf`, w, 'normal'); }
  d.setProperties({ title: `Cenová ponuka ${q.no}`, subject: q.title, author: q.dealer.name || '' });
  const set = (w, size, color = INK) => { d.setFont(w, 'normal'); d.setFontSize(size); d.setTextColor(color); };
  const wrap = (s, w) => d.splitTextToSize(clean(s), w);
  /** Text s hornou hranou v y; vráti výšku. */
  const text = (s, x, y, { w = 0, lh = 1.42, right = false } = {}) => {
    const size = d.getFontSize(), step = size * PT * lh, lines = w ? wrap(s, w) : [clean(s)];
    lines.forEach((l, i) => d.text(l, x, y + step * i + step / 2 + size * PT * .36, right ? { align: 'right' } : {}));
    return lines.length * step;
  };
  const rule = (y, x1 = L, x2 = R, c = LINE) => { d.setDrawColor(c); d.setLineWidth(.2); d.line(x1, y, x2, y); };
  const image = (data, x, y, bw, bh) => {
    const p = d.getImageProperties(data), k = Math.min(bw / p.width, bh / p.height);
    d.addImage(data, p.fileType, x, y + (bh - p.height * k) / 2, p.width * k, p.height * k);
  };
  let y = 0, heading = '';
  const header = title => {
    heading = title;
    if (images.logo) image(images.logo, L, 13, 60, 13);
    else if (q.dealer.name) { set('Bold', 11.5); text(wrap(q.dealer.name, 95)[0], L, 16.5); }
    set('Bold', 14, NAVY); text(title, R, 13.6, { right: true });
    set('Regular', 9.3, GREY); text(`č. ${q.no}`, R, 20.8, { right: true });
    y = 32.5;
  };
  const next = (title = heading) => { d.addPage(); header(title); };
  const h2 = () => { set('Bold', 15); y += text(q.title, L, y, { w: W, lh: 1.25 }) + 4; };

  // 1. strana: zákazník, auto, cena
  header('Cenová ponuka');
  const block = (x, w, label, name, rest) => {
    let k = y; set('Regular', 8, LIGHT); k += text(label, x, k);
    if (name) { set('Bold', 9.3); k += text(name, x, k, { w }); }
    set('Regular', 9.3); for (const r of rest) if (r) k += text(r, x, k, { w });
    return k;
  };
  const cw = (W - 16) / 3;
  const ends = [block(L, cw, 'Zákazník', q.customer.name || '–', [q.customer.addr, q.customer.contact]),
    block(L + cw + 8, cw, 'Predajca', q.dealer.name, [q.dealer.person, ...(q.dealer.contact || '').split('\n')])];
  const dx = L + 2 * (cw + 8); let k = block(dx, cw, 'Dátum vystavenia', skDate(q.date), []) + 1.5;
  if (q.validTo) { set('Regular', 8, LIGHT); k += text('Ponuka platí do', dx, k); set('Bold', 9.3); k += text(skDate(q.validTo), dx, k); }
  y = Math.max(...ends, k) + 6;
  set('Bold', 21); y += text(q.title, L, y, { w: W, lh: 1.15 });
  set('Regular', 9.3, GREY); y += 1 + text(q.sub || ' ', L, y + 1, { w: W }) + 4;

  // Fotka sa zmenší, len keď je príplatkov veľa.
  const rowH = 7.65, cuts = q.discounts ?? (q.discount ? [{ name: '', cents: q.discount, pct: null }] : []), extra = (q.lines.length > 1 ? 1 : 0) + cuts.length + (cuts.length > 1 ? 1 : 0);
  if (images.photo) {
    const need = 17 + (q.lines.length + extra) * rowH + 60, ph = Math.max(46, Math.min(69, BOTTOM - y - need));
    const p = d.getImageProperties(images.photo), k = W / p.width; // orez na stred podľa výšky rámu
    d.saveGraphicsState(); d.rect(L, y, W, ph, null); d.clip(); d.discardPath();
    const s = Math.max(k, ph / p.height); d.addImage(images.photo, p.fileType, L + (W - p.width * s) / 2, y + (ph - p.height * s) / 2, p.width * s, p.height * s, undefined, 'FAST');
    d.restoreGraphicsState(); y += ph + 4;
  }
  const facts = q.facts.filter(f => f.v);
  if (facts.length) {
    const size = facts.map(f => { set('Bold', 11); const a = d.getTextWidth(clean(f.v)); set('Regular', 8); return Math.max(a, d.getTextWidth(clean(f.l))); });
    const sum = size.reduce((a, b) => a + b, 0), gap = facts.length > 1 ? (W - sum) / (facts.length - 1) : 0;
    if (gap >= 4 || facts.length === 1) { let x = L; facts.forEach((f, i) => { set('Bold', 11); text(f.v, x, y); set('Regular', 8, GREY); text(f.l, x, y + 5.6); x += size[i] + gap; }); y += 15; }
    else { // dlhé údaje sa zalomia do rovnakých stĺpcov
      const w = (W - 4 * (facts.length - 1)) / facts.length; let m = 0;
      facts.forEach((f, i) => { const x = L + i * (w + 4); set('Bold', 9.5); const a = text(f.v, x, y, { w, lh: 1.25 }); set('Regular', 7.6, GREY); m = Math.max(m, a + .8 + text(f.l, x, y + a + .8, { w, lh: 1.25 })); });
      y += m + 5;
    }
  }
  const row = (a, b, bold) => {
    set(bold ? 'SemiBold' : 'Regular', 9.3); const n = wrap(a, W - 40).length * 9.3 * PT * 1.42 + 3;
    if (y + n > BOTTOM) next();
    text(a, L, y + 1.45, { w: W - 40 }); text(b, R, y + 1.45, { right: true }); y += n; rule(y);
  };
  for (const l of q.lines) row(l.name, l.cents === 0 ? 'bez príplatku' : eur(l.cents));
  if (q.lines.length > 1) row('Cenníková cena s príplatkami', eur(q.total), true);
  if (cuts.length === 1) row(`${cuts[0].name || 'Zľava z cenníkovej ceny'} (${pct(q.pct)})`, '−' + eur(cuts[0].cents));
  else if (cuts.length) { for (const c of cuts) row(`${c.name || 'Zľava'}${c.pct == null ? '' : ` (${pct(c.pct)})`}`, '−' + eur(c.cents)); row(`Zľavy spolu (${pct(q.pct)})`, '−' + eur(q.discount), true); }
  if (y + 48 > BOTTOM + 3) next();
  y += 3; d.setFillColor(NAVY); d.rect(L, y, W, 17.8, 'F');
  set('Regular', 9.3, '#ffffff'); text('Výsledná cena s DPH', L + 5, y + 6.6);
  set('Bold', 20, '#ffffff'); text(eur(q.final), R - 5, y + 3.9, { right: true });
  y += 19.8; set('Regular', 9.3, GREY);
  const vat = `DPH ${String(q.vat).replace('.', ',')}\u00a0% ${eur(q.vatAmount)}`;
  text(vat, R, y, { right: true }); text(`Cena bez DPH ${eur(q.net)}`, R - d.getTextWidth(vat) - 8, y, { right: true });
  y = Math.min(y + 19.5, 268); rule(y, L, L + 78, '#87919b'); rule(y, R - 78, R, '#87919b');
  set('Regular', 8, GREY); text('Za predajcu', L, y + 1); text('Zákazník', R - 78, y + 1);

  // 2. výbava v dvoch stĺpcoch
  if (q.equipment.length) {
    next('Výbava v cene'); h2();
    const colW = (W - 10) / 2, top0 = y; let col = 0, top = top0;
    const flow = h => {
      if (y + h <= BOTTOM) return;
      if (col === 0) { col = 1; y = top; } else { next(); col = 0; h2(); top = y; }
    };
    const itemH = s => { set('Regular', 8.8); return wrap(s, colW - 4).length * 8.8 * PT * 1.35 + 1.5; };
    for (const sec of q.equipment) {
      if (y > top) y += 5;
      flow(6.8 + itemH(sec.items[0]));
      set('Bold', 10.5, NAVY); text(sec.t, L + col * (colW + 10), y); y += 6.8;
      for (const it of sec.items) {
        const h = itemH(it); flow(h); const x = L + col * (colW + 10);
        d.setFillColor(NAVY); d.rect(x, y + 2.1, 1.4, 1.4, 'F');
        set('Regular', 8.8); text(it, x + 4, y + .75, { w: colW - 4, lh: 1.35 }); y += h;
      }
    }
  }

  // 3. technické parametre a záruka
  if (q.specs.length || q.warranty.length || q.source) {
    next('Technické parametre'); h2();
    const rowSize = (r, w) => {
      set('Medium', 8.8); const vw = Math.min(d.getTextWidth(clean(r[1])) + .5, w * .62), vh = wrap(r[1], vw).length;
      set('Regular', 8.8); return { vw, n: Math.max(vh, wrap(r[0], w - vw - 4).length) * 8.8 * PT * 1.42 + 2.7 };
    };
    const table = (sec, x, w, y0, paged) => {
      const first = rowSize(sec.rows[0], w).n;
      if (paged && y + 6.8 + first > BOTTOM) next();
      let k = paged ? y : y0;
      set('Bold', 10.5, NAVY); text(sec.t, x, k); k += 6.8;
      for (const r of sec.rows) {
        const { vw, n } = rowSize(r, w);
        if (paged && k + n > BOTTOM) { next(); k = y; }
        set('Regular', 8.8); text(r[0], x, k + 1.35, { w: w - vw - 4 });
        set('Medium', 8.8); wrap(r[1], vw).forEach((l, i) => text(l, x + w, k + 1.35 + i * 8.8 * PT * 1.42, { right: true }));
        k += n; rule(k, x, x + w);
      }
      return k;
    };
    const height = (sec, w) => 6.8 + sec.rows.reduce((s, r) => s + rowSize(r, w).n, 0);
    const half = (W - 10) / 2, S = q.specs;
    for (let i = 0; i < S.length; i++) {
      if (S[i].t === 'Rozmery' && S[i + 1]?.t === 'Hmotnosti' && Math.max(height(S[i], half), height(S[i + 1], half)) < 200) {
        if (y + Math.max(height(S[i], half), height(S[i + 1], half)) > BOTTOM) next();
        y = Math.max(table(S[i], L, half, y), table(S[i + 1], L + half + 10, half, y)) + 5; i++;
      } else y = table(S[i], L, W, y, true) + 5;
    }
    const para = (s, color, size = 8.6) => { set('Regular', size, color); const n = wrap(s, W).length * size * PT * 1.42; if (y + n > BOTTOM) next(); set('Regular', size, color); text(s, L, y, { w: W }); y += n + 2; };
    if (q.warranty.length) {
      if (y + 16 > BOTTOM) next();
      set('Bold', 10.5, NAVY); text('Záruka', L, y); y += 6.5; q.warranty.forEach(w => para(w, INK)); y += 3;
    }
    if (q.source) para(q.source, GREY);
  }
  const n = d.getNumberOfPages();
  for (let i = 1; i <= n; i++) { d.setPage(i); set('Regular', 7.6, LIGHT); if (q.dealer.name) text(wrap(q.dealer.name, 120)[0], L, 283.5); text(`Strana ${i} z ${n}`, R, 283.5, { right: true }); }
  return d.output('blob');
}

const NO = /^(|[-–—]|o|о|○|x|nie|n\/a)$/i;
const equip = (l, v) => {
  if (NO.test(v)) return null;
  const rest = v.replace(/^[●•✓]\s*|^(áno|štandard|s)$/i, '').trim();
  return !rest ? l : /^[(]|^LED/.test(rest) ? `${l} ${rest}` : `${l}: ${rest}`;
};
const grouped = (rows, make) => {
  const m = new Map();
  for (const r of rows) { const x = make(r); if (x) m.set(r.g || 'Ostatné', [...(m.get(r.g || 'Ostatné') || []), x]); }
  return [...m];
};
/** Rovnaký údaj v dvoch jednotkách (1,5 l a 1476 cm³) ide do jedného riadku ako vo vzore. */
const merged = (rows, i) => rows.reduce((out, r) => {
  const v = r.v[i] ?? '', text = !v || /^[-–—]$/.test(v) ? '' : r.u ? `${v} ${r.u}` : v, last = out.at(-1);
  if (last && text && last.text && last.l === r.l && last.g === r.g) last.text += ' / ' + text; else out.push({ g: r.g, l: r.l, text });
  return out;
}, []);
/** Z cenníka a výberu poskladá úplný obsah ponuky. */
export function quoteModel({ list, trimIndex, lines, result, color, chosen, no, date, validTo, customer, dealer, photo }) {
  const t = list.trims[trimIndex], title = list.title || [list.brand, list.model, t.name].filter(Boolean).join(' ');
  const eq = grouped(list.equipment, r => equip(r.l, r.v[trimIndex] ?? '')).map(([t, items]) => ({ t, items }));
  if (chosen.length) eq.unshift({ t: 'Príplatková výbava v tejto ponuke', items: chosen });
  const span = [list.validFrom && `od ${skDate(list.validFrom)}`, list.validTo && `do ${skDate(list.validTo)}`].filter(Boolean).join(' ');
  return {
    no, date, validTo, customer, dealer, title, sub: [t.sub, color && `farba ${color}`].filter(Boolean).join(' · '), photo: photo || null, facts: t.facts, lines,
    total: result.total, final: result.final, discount: result.discount, discounts: result.items, pct: result.pct, net: result.net, vat: list.vat, vatAmount: result.vatAmount,
    equipment: eq, specs: grouped(merged(list.specs, trimIndex), r => { return r.text ? [r.l, r.text] : null; }).map(([t, rows]) => ({ t, rows })),
    warranty: list.warranty, source: [`Údaje vychádzajú z cenníka ${list.brand} ${list.model}${span ? ` platného ${span}` : ''}.`, list.note].filter(Boolean).join(' '),
  };
}
