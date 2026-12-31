// Čítanie cenníkov Škoda podľa pevného rozloženia PDF (bez AI). Vstupom je geometria strán z geom.js.
const uniq = a => [...new Set(a)];
const norm = s => String(s).replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim();
const cx = t => t.x + t.w / 2;
const SUP = /^\(\d\)$/;
/** Texty zoradené do riadkov; každý riadok je zoznam textov zľava doprava. */
function lines(ts, tol = 3) {
  const out = [];
  for (const t of [...ts].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const l = out.at(-1); if (l && Math.abs(l.y - t.y) <= tol) l.t.push(t); else out.push({ y: t.y, t: [t] });
  }
  for (const l of out) l.t.sort((a, b) => a.x - b.x);
  return out;
}
const join = ts => { let s = '', e = 0; for (const t of ts) { s += (s && t.x - e > .9 ? ' ' : '') + t.s; e = t.x + t.w; } return norm(s); };
/** Riadky odseku spojí do jednej vety, delené slová cez lomku nechá pri sebe. */
const para = ls => norm(ls.map(l => join(l.t)).reduce((a, b) => a + (/\/$/.test(a) || !a ? '' : ' ') + b, '').replace(/([a-z])\((?=[A-ZČŽŠ])/g, '$1 (').replace('PremiumPoskytuje', 'Premium Poskytuje'));
const money = s => { const m = norm(s).replace(/ (?=\d{3}(\D|$))/g, '').match(/^-?(\d+(?:,\d+)?)$/); return m ? Math.round(Number(m[1].replace(',', '.')) * 100) : null; };
const drop = P => ({ ...P, text: P.text.filter(t => !(SUP.test(t.s.trim()) && t.h < 7) && !/skoda-auto\.sk$/.test(t.s) && !(t.s.trim() === '.' )) });
const bars = P => { const seen = new Set(); return P.rules.filter(r => r.w > 500 && r.w < 560 && r.h > 10 && r.h < 30).filter(r => { const k = Math.round(r.y); if (seen.has(k)) return false; seen.add(k); return true; }).map(r => ({ ...r, title: join(P.text.filter(t => t.y > r.y && t.y < r.y + r.h).sort((a, b) => a.x - b.x)) })).sort((a, b) => a.y - b.y); };

/* ---------- Motorizácie a podmienky ---------- */
const key = s => norm(s).toLowerCase().replace(/\s/g, '').replace(/,/g, '.');
const kw = s => Number((String(s).match(/(\d+)\s*kW(?!h)/) || [])[1]) || 0;
/** Platí výraz z cenníka ("HEV", "4x4", "Combi", "1.5 TSI 110 kW", "MP"...) pre motorizáciu? null = nerozumiem. */
export function term(raw, e) {
  const s = norm(raw).replace(/^(pre|len|iba|a|aj|motorizáci\S+|motor\S*)\s+/gi, '').replace(/\s*(motorizáci\S+|motory|motor)$/i, '').trim(), k = key(s), all = key([e.n, e.gear, e.drive].join(' '));
  let m;
  if (/^4x4$/i.test(s)) return e.drive === '4x4'; if (/^4x2$/i.test(s)) return e.drive !== '4x4';
  if (/^m-?hev$/i.test(s)) return /m-hev/i.test(e.n);
  if (/^phev$/i.test(s)) return /phev/i.test(e.n);
  if (/^hev$/i.test(s)) return /(^|\s)HEV/.test(e.n);
  if (/^(combi|liftback)$/i.test(s)) return e.body ? new RegExp(s, 'i').test(e.body) : null;
  if (/^(combi|liftback) phev$/i.test(s)) return e.body ? new RegExp(s.split(' ')[0], 'i').test(e.body) && /phev/i.test(e.n) : null;
  if (/^suv coup[ée]$/i.test(s)) return /coup/i.test(e.body);
  if (/^coup[ée]$/i.test(s)) return /coup/i.test(e.body); if (/^suv$/i.test(s)) return !/coup/i.test(e.body);
  if (/^(ap|dsg|automat\S*)$/i.test(s)) return / AP/.test(' ' + e.gear); if (/^(mp|manuál\S*)$/i.test(s)) return /MP/.test(e.gear);
  if (/^(vznetov\S*|diesel\S*|tdi|naftov\S*|nafta)$/i.test(s)) return /nafta/i.test(e.fuel); if (/^(zážihov\S*|tsi|benzín\S*)$/i.test(s)) return /benzín/i.test(e.fuel);
  if ((m = s.match(/^od (\d+) ?kW$/i))) return kw(e.n) >= Number(m[1]);
  if ((m = s.match(/^(?:(\d[.,]\d) ?(MPI|TSI|TDI)\S*(?: [A-Z]+)*)?\s*(\d+)? ?(kW)?\s*(?:\(\S+ ?k\))?\s*((?:\d° ?)?(?:MP|AP|DSG))?\s*(4x4)?$/)) && (m[1] || m[4]))
    return (!m[1] || key(e.n).startsWith(key(m[1] + m[2]))) && (!m[3] || kw(e.n) === Number(m[3])) && (!m[5] || key(e.gear).includes(key(m[5]).replace('dsg', 'ap').slice(0, 4)) || (/^(AP|DSG)$/.test(m[5]) && /AP/.test(e.gear)) || (m[5] === 'MP' && /MP/.test(e.gear))) && (!m[6] || e.drive === '4x4');
  if (/^(\d\d\w?)$/.test(s)) return new RegExp('^' + s + ',').test(e.n);
  void all; return null;
}
/** Zoznam výrazov spojených "a", čiarkou alebo lomkou: platí aspoň jeden. */
function anyTerm(s, e) {
  const p = norm(s).split(/\s*,\s*|\s*\/\s*|\s+a\s+|\s+alebo\s+/).filter(Boolean).map(x => term(x, e));
  return p.some(x => x === true) ? true : p.every(x => x === false) ? false : null;
}
/** (len pre X) / (iba pre X) / (okrem X) v názve položky. true = platí, false = neplatí, null = nevieme alebo bez podmienky. */
export function applies(text, e) {
  let r = null;
  const no = text.match(/\(nie je možné pre ([^()]+?)(?:, s [^()]*)?\)/i); if (no) { if (anyTerm(no[1], e) === true) return false; if (anyTerm(no[1], e) === false) r = true; }
  for (const m of text.matchAll(/\((?:platí )?(len|iba|okrem) (?:pre )?([^()]+)\)/gi)) {
    if (/\/pre /.test(m[2])) continue;
    const v = anyTerm(m[2], e); if (v == null) return null;
    r = (r ?? true) && (/okrem/i.test(m[1]) ? !v : v);
  }
  return r;
}
/** Dve ceny v jednom políčku: podľa textu položky určí, ktorá platí pre motorizáciu (0/1), inak null. */
export function which(text, e) {
  const s = norm(text); let m;
  if (/Liftback ?\/ ?Combi/.test(s)) return /combi/i.test(e.body) ? 1 : /liftback/i.test(e.body) ? 0 : null;
  if ((m = s.match(/okrem ([^()/]+(?:\/HEV)?) ?\/ ?pre ([^(),]+)/i))) { const v = anyTerm(m[2], e); return v == null ? null : v ? 1 : 0; }
  if (/4x2 ?\/ ?4x4/.test(s)) return e.drive === '4x4' ? 1 : 0;
  if (/zážihov\S* ?\/ ?vznetov/i.test(s)) return term('vznetové', e) ? 1 : 0;
  if ((m = s.match(/(?:cena )?(?:platí )?pre ([^()/]+?) ?\/ ?(?:pre )?([^(),]+)/i))) { const a = anyTerm(m[1], e), b = anyTerm(m[2], e); return a === true && b !== true ? 0 : b === true && a !== true ? 1 : null; }
  return null;
}

/* ---------- Cenník ---------- */
export function parseList(raw) {
  const pages = raw.map(drop), engines = [], levels = [], eq = [], options = [], colorNames = [], notes = [], problems = [];
  let model = '', validFrom = '', svcTo = '';
  for (const P of pages) for (const l of lines(P.text)) {
    const s = join(l.t); let m;
    if (!model && (m = s.match(/^Cenník Škoda (.+)$/))) model = m[1];
    if ((m = s.match(/Servis grátis platí do (\d+)\. ?(\d+)\. ?(\d{4})/))) svcTo = `${m[3]}-${m[2].padStart(2, 0)}-${m[1].padStart(2, 0)}`;
    if ((m = s.match(/platný od (\d\d)\.(\d\d)\.(\d{4})/))) validFrom = `${m[3]}-${m[2]}-${m[1]}`;
  }
  // 1. cenové tabuľky
  for (const P of pages) {
    const bs = bars(P); if (!P.text.some(t => /^Akciová cena/.test(t.s.trim()))) continue;
    bs.forEach((b, i) => {
      const end = bs[i + 1]?.y ?? P.H, ts = P.text.filter(t => t.y > b.y + b.h && t.y < end);
      const base = ts.filter(t => /^(Základná cena|Cena s DPH)$/.test(t.s.trim())); if (!base.length) return;
      const head = lines(ts.filter(t => t.y < base[0].y - 5)).flatMap(l => l.t), hx = Math.max(...head.filter(t => /^Cena/.test(t.s.trim())).map(cx));
      const cols = head.filter(t => cx(t) > hx + 20).map(t => ({ n: norm(t.s), x: cx(t) })).sort((a, b) => a.x - b.x);
      for (const c of cols) if (!levels.includes(c.n)) levels.push(c.n);
      const hc = re => { const t = head.find(t => re.test(t.s)); return t ? { x: t.x, c: cx(t) } : null; };
      const H = { fuel: hc(/Palivo/), gear: hc(/Prevodovka/), drive: hc(/Pohon/), range: hc(/Dojazd/) }, ev = !H.fuel;
      base.forEach((t, k) => {
        const y0 = t.y - 6, y1 = (base[k + 1]?.y ?? t.y + 38) - 6, r = ts.filter(x => x.y >= y0 && x.y < Math.min(y1, y0 + 42));
        const at = (re) => r.filter(x => re.test(x.s.trim()))[0]?.y, rowv = y => cols.map(c => { const v = r.find(x => Math.abs(x.y - y) < 3 && Math.abs(cx(x) - c.x) < 22); return v ? money(v.s) : null; });
        const left = c => para(lines(r.filter(x => cx(x) > c.a && cx(x) < c.b)));
        const cs = [H.fuel, H.gear, H.drive, H.range].filter(Boolean), px = t.x - 4, near = h => { if (!h) return ''; const o = cs.filter(c => c !== h); return left({ a: Math.max(...o.filter(c => c.c < h.c).map(c => (c.c + h.c) / 2), h.c - 40), b: Math.min(...o.filter(c => c.c > h.c).map(c => (c.c + h.c) / 2), px) }); };
        const nx = Math.min(...cs.map(c => c.x)) - 2, price = rowv(t.y), intro = rowv(at(/^Akciová cena/)), off = rowv(at(/^Zvýhodnenie/));
        const isFuel = x => /^(Benzín|Nafta|Elektrina)( ?\/)?$/.test(x.s.trim());
        let n = join(lines(r.filter(x => x.x < nx && !isFuel(x))).flatMap(l => l.t)).replace(/ \d° AP DSG$/, '').replace(/(\d)kW/g, '$1 kW');
        cols.forEach((c, j) => { if (price[j] != null && (intro[j] == null || off[j] == null || price[j] - off[j] !== intro[j])) problems.push(`${n} ${c.n}: ${price[j]} - ${off[j]} != ${intro[j]}`); });
        engines.push({ n, body: bs.filter(x => x.title !== b.title).length || /Liftback|Combi/.test(b.title) ? b.title : '', fuel: ev ? 'Elektrina' : r.filter(isFuel).map(x => x.s.replace('/', '').trim()).join(' / '), gear: near(H.gear), drive: near(H.drive), range: near(H.range), price: Object.fromEntries(cols.map((c, j) => [c.n, [price[j], intro[j]]])) });
      });
    });
    for (const l of lines(P.text)) { const s = join(l.t); if (/^\(\d\) .*(Zvýhodnenie|Akčný model)/.test(s)) notes.push(s); }
  }
  // 2. základná výbava: dva stĺpce, položky delia linky
  const lvTitle = t => { const m = t.match(/^(.+?)(?: \(navyše oproti (.+?)\))?$/); return m && levels.includes(m[1]) ? m : null; }, parent = {};
  let opt = false, last = null;
  for (const P0 of pages) {
    if (opt) break; const stop = P0.text.find(t => /^Doplnková výbava/.test(t.s.trim()) && t.h > 11)?.y; if (stop) opt = true;
    if (P0.text.some(t => /^Akciová cena/.test(t.s.trim()))) continue;
    const P = { ...P0, text: P0.text.filter(t => t.h < 11 && !(t.y > stop)) };
    const bs = bars(P).map(b => ({ ...b, m: lvTitle(b.title) })).filter(b => b.m && !(b.y > stop));
    if (last && bs[0]?.y > 60 || last && !bs.length && P.text.length) bs.unshift({ y: 10, h: 0, m: [last, last] }); // pokračovanie z predošlej strany
    if (bs.length) last = bs.at(-1).m[1];
    bs.forEach((b, i) => {
      if (b.m[2]) parent[b.m[1]] = b.m[2];
      const y0 = b.y + b.h, y1 = bs[i + 1]?.y ?? (stop ? stop - 10 : P.H - 20);
      for (const [a, z] of [[0, 298], [298, 700]]) {
        const ts = P.text.filter(t => t.y > y0 && t.y < y1 && t.x >= a && t.x < z), rs = uniq(P.rules.filter(r => r.h < 2 && r.w > 200 && r.w < 300 && r.y > y0 && r.y < y1 && r.x + 5 >= a && r.x < z).map(r => Math.round(r.y * 2) / 2)).sort((p, q) => p - q);
        let from = y0; for (const y of [...rs, y1]) { const g = lines(ts.filter(t => t.y > from && t.y <= y)); if (g.length) eq.push({ lv: b.m[1], l: para(g) }); from = y; }
      }
    });
  }
  // 3. doplnková výbava
  opt = false; let sec = '', cols = null;
  for (const P of pages) {
    if (P.text.some(t => /^Doplnková výbava/.test(t.s.trim()) && t.h > 11)) opt = true;
    if (!opt) continue;
    const ls = lines(P.text), marks = [];
    for (const l of ls) {
      const s = join(l.t); let rest = s, first = l.t[0]; if (first.x > 45) continue;
      if (/^Poznámky/.test(s) || /^• Základná výbava/.test(s) || /^Ponuka farieb/.test(s)) { marks.push({ y: l.y, end: 1 }); continue; }
      if (/^Servisné balíčky/.test(s) && /Basic/.test(s)) { marks.push({ y: l.y, sec: 'Servisné balíčky', cols: l.t.filter(t => /^(Basic|Professional)$/.test(t.s.trim())).map(t => ({ n: norm(t.s), x: cx(t) })) }); continue; }
      const c = []; // názvy výbav môžu byť v jednom texte
      for (const n of [...levels].sort((a, b) => b.length - a.length)) for (const t of l.t.slice(1)) { const i = t.s.indexOf(n); if (i < 0 || c.some(q => q.t === t && i < q.i + q.n.length && i + n.length > q.i)) continue; c.push({ n, t, i, x: t.x + t.w * (i + n.length / 2) / t.s.length }); }
      if (c.length === levels.length && !/\d{3}/.test(c.reduce((x, q) => x.replace(q.n, ''), s))) marks.push({ y: l.y, sec: norm(first.s), cols: c.sort((a, b) => a.x - b.x) });
    }
    marks.sort((a, b) => a.y - b.y);
    const cut = uniq(P.rules.filter(r => r.h < 2 && r.w > 500 && r.w < 560).map(r => Math.round(r.y * 2) / 2)).concat(marks.map(m => m.y + 7)).sort((a, b) => a - b);
    marks.forEach((m, i) => {
      if (m.end) return; const y1 = marks[i + 1] ? marks[i + 1].y - 7 : P.H - 25, C = m.cols, svc = m.sec === 'Servisné balíčky';
      const gap = C.length > 1 ? Math.min(...C.slice(1).map((c, k) => c.x - C[k].x)) / 2 : 40;
      const ys = [m.y + 7, ...cut.filter(y => y > m.y + 8 && y < y1), y1];
      for (let k = 0; k + 1 < ys.length; k++) {
        const ts = P.text.filter(t => t.y > ys[k] && t.y <= ys[k + 1]); if (!ts.length) continue;
        // dve políčka v jednom texte: "1243 / 1434 1243 / 1434"
        const vals = ts.flatMap(t => { const q = t.s.match(/^(\d+ ?\/ ?\d+)( +)(\d+ ?\/ ?\d+)$/); return q ? [{ ...t, s: q[1], w: t.w * .4 }, { ...t, s: q[3], x: t.x + t.w * .6, w: t.w * .4 }] : [t]; }).filter(t => cx(t) > C[0].x - gap), left = ts.filter(t => cx(t) <= C[0].x - gap);
        const code = left.filter(t => cx(t) > C[0].x - 120 && /^\*?[A-Z0-9]{3}([\/,+]\s?[A-Z0-9]{3})*\/?$/.test(t.s.trim()) && left.every(o => o === t || o.x <= t.x + 3 || Math.abs(o.y - t.y) > 60));
        const body = left.filter(t => !code.includes(t)), bx = Math.min(...body.filter(t => /^›/.test(t.s.trim())).map(t => t.x));
        const nm = body.filter(t => !(t.x >= bx - 2)), ds = body.filter(t => t.x >= bx - 2);
        const items = [], extra = [];
        for (const l of lines(ds)) { const s = join(l.t); if (/^›/.test(s)) items.push(s.replace(/^›\s*/, '')); else if (/^\(/.test(s) || !items.length || extra.length && !/\)$/.test(extra.at(-1)) && /^\(/.test(extra.at(-1))) extra.length && /^\(/.test(extra.at(-1)) && !/\)$/.test(extra.at(-1)) ? extra[extra.length - 1] += ' ' + s : extra.push(s); else items[items.length - 1] = norm(items.at(-1) + (/\/$/.test(items.at(-1)) ? '' : ' ') + s); }
        // dve sumy pod sebou: horná je v cenníku prečiarknutá, platí dolná
        const old = {}, cell = C.map(c => { const q = lines(vals.filter(t => Math.abs(cx(t) - c.x) <= gap)).map(l => join(l.t)); if (q.length === 2 && q.every(x => money(x) != null)) { old[c.n] = money(q[0]); return q[1]; } return q.join(' '); });
        const full = para(lines(nm)); if (!full && !items.length) { if (cell.some(Boolean)) problems.push('bez názvu: ' + cell); continue; }
        if (nm.length && !cell.some(Boolean) && !code.length) { problems.push(`${m.sec}: riadok bez cien: ${full}`); }
        options.push({ sec: m.sec, svc, full, code: code.map(t => t.s.trim().replace(/^\*/, '')).join(''), items, extra, old, cell: Object.fromEntries(C.map((c, j) => [c.n, cell[j]])), p: P });
      }
    });
  }
  // 4. farby
  for (const P of pages) for (const t of colorTexts(P)) if (!colorNames.some(c => c.name === t.name && c.kind === t.kind)) colorNames.push(t);
  return { model, validFrom, levels, engines, eq, parent, options, colorNames, notes, problems, svcTo };
}
function colorTexts(P) {
  if (!P.text.some(t => /^Ponuka farieb/.test(t.s.trim()))) return [];
  const y0 = P.text.find(t => /^Ponuka farieb/.test(t.s.trim())).y, out = [];
  for (const t of P.text.filter(t => t.y > y0)) {
    // popis farby môže pokračovať na ďalšom riadku pod sebou
    const next = P.text.find(o => o !== t && o.y > t.y + 5 && o.y < t.y + 14 && Math.abs(o.x - t.x) < 40 && !/,.*(uni|metal|mat)/.test(t.s)), s = norm(t.s + (next && /^[A-ZČŽŠ]\S+ .*(,|strechou( Mystery)?)$/.test(norm(t.s)) || next && /strechou/.test(t.s) ? ' ' + next.s : ''));
    const m = s.match(/^(\S+ .+?),? (uni|metalíza|metalická|matná)$/); if (m) out.push({ name: m[1].replace(/^Siva /, 'Sivá ').replace(/^Energy Blue$/, 'Modrá Energy'), kind: m[2].replace('metalíza', 'metalická') });
  }
  return out;
}

/* ---------- Technické údaje ---------- */
const GROUPS = [[/^Rozmery/, 'Rozmery'], [/^Objem batož/, 'Rozmery'], [/^Hmotnos/, 'Hmotnosti'], [/^Motory/, 'Motor'], [/^Poháňacia/, 'Motor'], [/^Elektromotor/, 'Elektromotor'], [/^Vysokonapä/, 'Batéria a nabíjanie'], [/^Výkony/, 'Výkony a spotreba'], [/^Spotreba/, 'Výkony a spotreba']];
export function parseTech(raw) {
  const cols = [], rows = []; let base = '', notes = [];
  raw.forEach(P0 => {
    const P = drop(P0), title = P.text.find(t => t.y < 48 && /^Škoda /.test(t.s)), head = P.rules.filter(r => r.y < 60 && r.y > 45 && r.h > 20 && r.h < 50 && r.x > 200).sort((a, b) => a.x - b.x);
    if (!head.length) return; const hb = head[0].y + head[0].h, body = title ? norm(title.s) : base; base = body;
    // tučný text je v PDF vykreslený dvakrát
    const txt = P.text.filter((t, i) => !P.text.some((o, j) => j < i && o.s === t.s && Math.abs(o.x - t.x) < 2 && Math.abs(o.y - t.y) < 2));
    const mine = []; for (const r of head) { if (mine.some(c => Math.abs(c.x - r.x) < 5)) continue; const n = lines(txt.filter(t => t.y > r.y && t.y < hb && cx(t) > r.x && cx(t) < r.x + r.w)); mine.push({ x: r.x, w: r.w, n: n.map(l => { let s = '', e = 0; for (const t of l.t) if (t.x >= e - 1) { s += (s && t.x - e > .9 ? ' ' : '') + t.s; e = t.x + t.w; } return norm(s); }).join(' '), body }); }
    for (const c of mine) { const q = cols.find(q => q.n === c.n && q.body === c.body); if (q) c.i = q.i; else { c.i = cols.length; cols.push(c); } }
    const rs = uniq(P.rules.filter(r => r.w > 1100 && r.y > hb - 2).map(r => Math.round(r.y))).sort((a, b) => a - b); let g = 'Rozmery', stop = false;
    for (let k = 0; k < rs.length; k++) {
      const ts = txt.filter(t => t.y > rs[k] && t.y <= (rs[k + 1] ?? rs[k] + 30)), lab = ts.filter(t => t.x < 240 && t.x < mine[0].x), label = para(lines(lab)), vals = ts.filter(t => !lab.includes(t));
      if (/^Poznámky/.test(label)) stop = true; if (stop || !label) continue;
      if (!vals.length) { const q = GROUPS.find(([re]) => re.test(label)); if (q) g = q[1]; continue; }
      const v = mine.map(c => para(lines(vals.filter(t => cx(t) > c.x && cx(t) < c.x + c.w))));
      vals.filter(t => !mine.some(c => cx(t) > c.x && cx(t) < c.x + c.w)).forEach(t => notes.push('mimo stĺpca: ' + t.s));
      let r = rows.find(r => r.l === label && r.g === g); if (!r) rows.push(r = { g, l: label, v: {} }); mine.forEach((c, i) => r.v[c.i] = v[i]);
    }
    const from = txt.find(t => /^Poznámky/.test(t.s.trim())); if (from) for (const l of lines(txt.filter(t => t.y > from.y + 5 && t.y < 690))) { const s = join(l.t); if (/^(\*|\( ?\))/.test(s) && !notes.includes(s)) notes.push(s); }
  });
  return { cols, rows, notes };
}
/** Priradí motorizácii z cenníka stĺpec technických údajov. */
export function techCol(e, T, many) {
  const fam = e.n.match(/^(\d\.\d) ?(MPI|TSI|TDI)/), P = kw(e.n);
  const ok = T.cols.filter(c => {
    const n = c.n.replace(/(\d),(\d) (MPI|TSI|TDI)/, '$1.$2 $3');
    if (many && e.body && T.cols.some(q => q.body !== c.body)) { const b = /Combi/.test(e.body) ? /Combi/ : /Coup/.test(e.body) ? /Coup/ : null; if (b ? !b.test(c.body) : /Combi|Coup/.test(c.body)) return false; }
    if (kw(n) !== P) return false;
    if (fam && !key(n).includes(key(fam[1] + fam[2]))) return false;
    if (/HEV/.test(e.n) || /HEV/.test(n)) { const t = s => /PHEV/.test(s) ? 'p' : /m-HEV/.test(s) ? 'm' : /HEV/.test(s) ? 'h' : ''; if (t(e.n) !== t(n)) return false; }
    if (e.gear && /[MA]P/.test(n) && (/MP/.test(e.gear) !== /MP/.test(n))) return false;
    if (/4x4/.test(n) !== (e.drive === '4x4') && T.cols.some(q => q !== c && kw(q.n) === P && /4x4/.test(q.n) !== /4x4/.test(n) && q.body === c.body && key(q.n).slice(0, 6) === key(c.n).slice(0, 6))) return false;
    return true;
  });
  return ok.length === 1 ? ok[0].i : null;
}

/* ---------- Zloženie do údajov appky ---------- */
const COND = /možné|platí|cena|\blen\b|okrem|\biba\b|\bpre\b|kombináci|navyše|výrobne|nezahŕňa|možné/i;
/** Podmienky v zátvorkách oddelí od názvu. */
export function splitName(s) {
  const note = []; let n = s.replace(/\((?:[^()]|\([^()]*\))*\)/g, m => COND.test(m) ? (note.push(m.slice(1, -1).trim()), '') : m);
  n = n.replace(/\s*(Navyše oproti [^(]+|navyše oproti [^(]+)$/, (m, a) => (note.unshift(a.trim()), ''));
  n = n.replace(/\([^()]*$/, m => COND.test(m) ? (note.push(m.slice(1).trim()), '') : m);
  n = n.replace(/\s*\((Liftback ?\/ ?Combi|(Selection|Top Selection)( ?\/ ?(Top Selection|Selection))*)\)/g, '').replace(/\s*([Nn]avyše oproti [^(]+)$/, (m, a) => (note.unshift(a.trim()), ''));
  return { name: norm(n).replace(/ ([,)])/g, '$1').replace(/[\s,:–-]+$/, ''), note };
}
const CAT = [['Asistenčné systémy', /assist|asistent|tempomat|kamera|parkova|rozpoznávanie dopravn|čítanie dopravn|area view|obmedzovač|cruise|traffic jam/i],
  ['Bezpečnosť', /airbag|ESC |isofix|poistk|tlaku v pneu|TPM|ecall|brzd|alarm|zamykan|kessy|tyre ?fit|rezerv|hlavov(á|é) opierk|opierky hlavy|digitálny kľúč|crew protect|front assist/i],
  ['Kolesá a exteriér', /disk|kolies|strešný nosič|nárazník|okenné|podokenn|podvozok|riadenie|prahy dverí|maska|spojler|ťažné|tónovan|sunset|stierač|stmavené|lišt|čierne dizajn|kryt vonkajš/i],
  ['Osvetlenie a zrkadlá', /svetl|osvetlen|zrkadl|svetelný|light band|matrix|LED /i]];
const cat = s => (/front assist|crew protect/i.test(s) ? 'Asistenčné systémy' : CAT.find(([, re]) => re.test(s))?.[0]) || 'Komfort';
const ORDER = ['Asistenčné systémy', 'Osvetlenie a zrkadlá', 'Komfort', 'Bezpečnosť', 'Kolesá a exteriér'];
/** Rodiny, kde vyššia výbava nahrádza položku nižšej (dve sady kolies či dva volanty v jednej ponuke nemajú byť). */
const FAMILY = [['int', /^(Interiér |Lodge - )/i], ['kol', /^(Oceľové )?disky|^Oceľové disky/i], ['vol', /ramenný.*volant|^Vyhrievaný.*volant/i], ['kok', /^(\d+([.,]\d)?" )?(virtuálny kokpit|digitálny (prístrojový|kokpit))/i], ['kli', /^(manuálna )?klimatizácia|^climatronic|automatická klimatizácia/i], ['bri', /^zadné kotúčové brzdy/i], ['pal', /^poťah (prístrojovej|palubnej) dosky/i],
  ['klu', /^(centrálne zamykanie|easy start|kessy)/i], ['fun', /^funkčný paket/i], ['zad', /^(full )?led zadné svetlá|^zadné svetlá s led/i], ['pre', /^((full )?led (hlavné|predné) svetlomety|matrix)/i], ['zrk', /^Elektricky.*vonkajšie spätné zrkadlá/i, /vyhrievan/], ['okn', /^Elektrické ovládanie okien/i, /vpredu a vzadu/], ['amb', /^ambientné/i], ['nos', /^strešný nosič/i], ['lak', /^lakťová opierka(?! vzadu)/i], ['tmp', /tempomat/i], ['dst', /^dáždnik/i], ['nar', /^športový predný a zadný nárazník/i]];
export const fam = s => FAMILY.find(([, re]) => re.test(s))?.[0];
const replaces = (y, f) => { const c = FAMILY.find(q => q[0] === f)?.[2]; return !c || c.test(y); };

export function build(raw, tech) {
  const { levels, engines: E, parent } = raw, warn = [...raw.problems], model = raw.model;
  const chain = l => { const c = [l]; while (parent[c[0]] && !c.includes(parent[c[0]])) c.unshift(parent[c[0]]); return c; };
  levels.forEach((l, i) => { if (i && !parent[l]) warn.push(`Výbava ${l} nemá uvedené, na čo nadväzuje.`); });
  const warranty = [], equipment = [];
  for (const x of raw.eq) x.l = x.l.replace(/ \(\d\)(?=$| )/g, '');
  const isW = s => /^(Predĺžená )?záruka |^Predĺžená záruka|Garancia Mobility/i.test(s), W = raw.eq.filter(x => isW(x.l));
  for (const x of W) if (!warranty.includes(x.l)) warranty.push(x.l);
  const eqs = raw.eq.filter(x => !isW(x.l));
  for (const x of eqs) {
    const f = fam(x.l), v = levels.map(l => {
      const c = chain(l), i = c.indexOf(x.lv); if (i < 0) return '–';
      const repl = f && eqs.some(y => y !== x && fam(y.l) === f && c.indexOf(y.lv) > i && replaces(y.l, f) && (!/\((len|iba|okrem)/.test(y.l) || splitName(y.l).name === splitName(x.l).name)); return repl ? '–' : '●';
    });
    const same = equipment.find(r => r.l === x.l); if (same) { same.v = same.v.map((a, i) => a === '●' ? a : v[i]); continue; }
    const row = { g: cat(x.l), l: x.l, v }, on = E.map(e => applies(x.l, e));
    if (on.every(a => a != null)) { row.en = E.map((_, i) => i).filter(i => on[i]); row.l = splitName(x.l).name; if (row.en.length === E.length) delete row.en; }
    equipment.push(row);
  }
  // motorizačne podmienené kolesá a pod. nahrádzajú základné len pre dané motory
  for (const r of equipment.filter(r => r.en)) { const f = fam(r.l); if (f) for (const o of equipment) if (o !== r && fam(o.l) === f && eqs.findIndex(x => splitName(x.l).name === splitName(o.l).name) < eqs.findIndex(x => splitName(x.l).name === r.l) && levels.some((_, i) => o.v[i] === '●' && r.v[i] === '●')) { (o.not ??= []).push({ en: r.en, lv: levels.map((_, i) => i).filter(i => r.v[i] === '●') }); } }
  // zložená položka s menším kokpitom: vo vyššej výbave s väčším kokpitom sa vypustí len tá časť
  const bigger = eqs.filter(y => /^((virtuálny kokpit.*)?10"|10" virtuálny)/i.test(y.l));
  for (const r of [...equipment]) if (/, 8" virtuálny kokpit/.test(r.l)) { const hi = levels.map((l, i) => r.v[i] === '●' && bigger.some(y => chain(l).includes(y.lv))); if (hi.some(Boolean)) { equipment.push({ ...r, l: r.l.replace(/, 8" virtuálny kokpit/, ''), v: hi.map(h => h ? '●' : '–') }); r.v = r.v.map((v, i) => hi[i] ? '–' : v); } }
  equipment.sort((a, b) => ORDER.indexOf(a.g) - ORDER.indexOf(b.g));
  // príplatky
  const cellPrice = (s, text) => {
    const c = norm(s); if (!c || /^[−–-]$/.test(c)) return 'x'; if (c === '•') return 's';
    const one = p => { p = norm(p); return p === '•' ? 's' : /^[−–-]$/.test(p) ? 'x' : money(p); };
    if (one(c) != null) return one(c);
    const p = c.split('/').map(one); if (p.length === 2 && p.every(q => q != null)) { const w = E.map(e => which(text, e)); return w.every(q => q != null) ? E.map((_, i) => p[w[i]]) : (warn.push(`Dve ceny bez jasnej podmienky: ${text} [${c}]`), null); }
    warn.push(`Nejasná cena: ${text} [${c}]`); return null;
  };
  const options = [], paint = [];
  for (const o of raw.options) {
    const all = [o.full, ...o.items, ...o.extra].join(' ');
    if (o.svc) { // prečiarknutá cena a cena po akcii: platí druhá
      for (const [n, s] of Object.entries(o.cell)) { if (/^[−–-]?$/.test(s)) continue; const free = /•$/.test(s), two = s.match(/^([\d ]*\d) (\d{3,4})$/), old = free ? money(s.replace(/•/, '')) : two && s.length > 6 ? money(s.split(' ')[0]) : null, p = free ? 0 : old != null ? money(s.split(' ').at(-1)) : money(s);
        if (p == null) warn.push(`Servis: ${o.full} [${s}]`); options.push({ g: o.sec, name: `Servisný balík ${n}: ${norm(o.full.replace(/\(\d\)/, ''))}`, code: '', items: [], note: old ? `V cenníku je pôvodná cena ${old / 100} € a cena s akciou Servis grátis, použitá je akciová.` : free ? 'Podľa cenníka v cene vozidla.' : '', p: levels.map(() => p), ...((old || free) && raw.svcTo ? { until: raw.svcTo } : {}) }); }
      continue;
    }
    const { name, note } = splitName(o.full); for (const [l, c] of Object.entries(o.old || {})) note.push(`${l}: prečiarknutá cena ${c / 100} €, použitá je akciová`); const p = levels.map(l => cellPrice(o.cell[l] ?? '', all));
    if (/^(UNI|SPE|MET|FLT|XTR|MAT)$/.test(o.code)) { paint.push({ name: o.full, code: o.code, p, on: o.full }); continue; }
    if (p.every(q => q === 'x')) { warn.push(`Bez ceny vo všetkých výbavách: ${o.full}`); continue; }
    if (p.every(q => q === 's')) continue;
    if (o.code === 'EA4' && p.every(q => q === 's' || q === 0) && warranty.some(w => /100 000/.test(w))) continue; // je už v záruke
    const on = E.map(e => applies(o.full + ' ' + o.extra.join(' '), e)), r = { g: o.sec.replace(/^Kombinačné ceny.*/, 'Kombinačné ceny pre akčné pakety'), name, code: o.code, items: o.items, note: [...note, ...o.extra.map(s => s.replace(/^\((.*)\)$/, '$1').replace(/:$/, ''))].join('; '), p };
    if (on.some(a => a === false) && on.some(a => a !== false)) r.en = E.map((_, i) => i).filter(i => on[i] !== false);
    options.push(r);
  }
  // farby: menovite, inak skupina metalických farieb
  const stem = s => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''), generic = /^(biela|modra|cierna|siva|cervena|zelena|strieborna|zlata|oranzova|zlta|bezova|s|ciernou|strechou|mystery|farba|uni)$/;
  const colors = raw.colorNames.map(c => {
    const words = stem(c.name).split(/\s+/).filter(w => !generic.test(w)), mystery = /^Čierna Mystery/.test(c.name);
    const by = c.kind === 'matná' ? paint.find(p => p.code === 'MAT') : paint.find(p => !mystery && p.code !== 'MAT' && words.some(w => stem(p.name).includes(w))) || (c.kind === 'metalická' ? paint.find(p => /metalick\S* farby/i.test(p.name) && p.code === 'MET') : null);
    if (!by) warn.push(`Farba bez ceny: ${c.name}`);
    return { name: c.kind === 'matná' ? c.name + ' matná' : c.name, kind: c.kind === 'uni' ? 'Farba' : c.kind === 'matná' ? 'Matná farba' : 'Metalická farba', p: by ? by.p : levels.map(() => null), why: by ? `Podľa riadku „${by.name}“ v cenníku.` : 'Cenník túto cenu jednoznačne neuvádza.' };
  });
  for (const p of paint) if (/^Fleet/.test(p.name)) colors.push({ name: 'Fleet farba', kind: '', p: p.p, why: p.name, en: E.map((_, i) => i).filter(i => !/nie je možné pre HEV/.test(p.name) || !term('HEV', E[i])) });
  // technické údaje
  const map = E.map(e => tech ? techCol(e, tech, true) : null), specs = [];
  E.forEach((e, i) => { if (tech && map[i] == null) warn.push(`Bez technických údajov: ${e.body} ${e.n} ${e.gear} ${e.drive}`); });
  if (tech) for (const r of tech.rows) {
    const v = map.map(i => i == null ? '' : r.v[i] ?? ''); if (!v.some(x => x && !/^[−–-]$/.test(x))) continue;
    const l = r.l.replace(/\s*\*+$/, '').replace(/cm3/, 'cm³').replace(/CO2/, 'CO₂'); specs.push({ g: r.g, l, u: '', v: v.map(x => x.replace(/^−$/, '–')) });
  }
  const gi = ['Motor', 'Elektromotor', 'Batéria a nabíjanie', 'Výkony a spotreba', 'Rozmery', 'Hmotnosti']; specs.sort((a, b) => gi.indexOf(a.g) - gi.indexOf(b.g));
  const sp = (re, i) => specs.find(r => re.test(r.l))?.v[i] || '';
  const facts = E.map((e, i) => {
    const ev = e.fuel === 'Elektrina', p = `${kw(e.n)} kW`, dr = e.drive === '4x4' ? '4x4' : e.drive.charAt(0).toUpperCase() + e.drive.slice(1);
    if (ev) return [[p, 'výkon'], [(e.n.match(/[\d,]+ kWh/) || [''])[0], 'batéria'], [e.range.replace(/\s*\(.*$/, ''), 'dojazd WLTP'], [sp(/^Zrýchlenie/, i) && sp(/^Zrýchlenie/, i) + ' s', 'z 0 na 100 km/h'], [dr, 'pohon']];
    const cons = sp(/^Kombinovaná \(l/, i); return [[p, 'výkon'], [e.n.replace(/\s*\d+ kW.*?\)/, '').trim(), e.fuel.toLowerCase().replace(/ ?\/ ?/, ' / ')], [e.gear, /MP/.test(e.gear) ? 'manuálna prevodovka' : 'automatická prevodovka'], [cons && cons + ' l/100 km', 'spotreba WLTP'], [dr, 'pohon']];
  }).map(f => f.filter(x => x[0]).map(([v, l]) => ({ v, l })));
  const bodies = uniq(E.map(e => e.body).filter(Boolean)), short = b => bodies.length > 1 ? b : '';
  const engines = E.map((e, i) => ({ body: short(e.body), name: [short(e.body), e.n, e.gear, e.drive].filter(Boolean).join(', ').replace(/, (\d° ?\S+( DSG)?), /, ', $1, '), title: [short(e.body) || model, e.fuel === 'Elektrina' ? e.n.replace(/, .*$/, '').replace(/^\d+ kW$/, '').replace(/^RS$/, '') : e.n.replace(/\s*\(.*?\)/, ''), e.gear && e.gear.replace(' DSG', ''), e.drive === '4x4' ? '4x4' : ''].filter(Boolean).join(' '), sub: [e.n, e.fuel, e.gear, e.drive === '4x4' ? 'pohon 4x4' : `${e.drive} pohon`].filter(Boolean).join(', '), facts: facts[i] }));
  const introNote = /Akčný model/.test(raw.notes.join()) ? 'nedá sa kombinovať s veľkoodberateľskými podmienkami' : raw.notes.length ? 'nedá sa kombinovať s akciovou cenou pre firmy a podnikateľov' : '';
  const trims = []; E.forEach((e, en) => levels.forEach((l, lv) => { const [price, intro] = e.price[l] || []; if (price != null) trims.push({ id: `t${en}-${lv}`, en, lv, name: l, price, intro: intro ?? null, introNote }); }));
  const note = [tech?.notes.filter(n => /^(\*|\( ?\))/.test(n)).join('. '), 'Údaje sú informatívne, výrobca si vyhradzuje právo na zmeny.'].filter(Boolean).join('. ');
  return { list: { kind: 'skoda', brand: 'Škoda', model, validFrom: raw.validFrom, validTo: '', vat: 23, levels, engines, trims, options, colors, equipment, specs, warranty, note, photos: [] }, warn };
}

/* ---------- Pohľad na jednu motorizáciu a výbavu ---------- */
/** Názov auta bez opakovania ("Fabia 130" + "Fabia 130", "Elroq RS" + "RS Ultimate"). */
export function carName(list, t) {
  const e = list.engines[t.en], bat = e.sub.match(/^\d+x?(?=,)/)?.[0], w = `${e.body || list.model}${bat ? ' ' + bat : ''}`.split(' '), l = t.name.split(' ');
  for (let k = Math.min(w.length, l.length); k > 0; k--) if (w.slice(-k).join(' ') === l.slice(0, k).join(' ')) return [...w, ...l.slice(k)].join(' ');
  return w.join(' ').includes(t.name) ? w.join(' ') : [...w, ...l].join(' ');
}
const at = (p, t) => { const v = p[t.lv]; return Array.isArray(v) ? v[t.en] : v; };
/** Z cenníka Škoda spraví obyčajný cenník s jedinou výbavou; ostatný kód appky o motorizáciách nevie. */
export function flat(list, trimIndex) {
  const t = list.trims[trimIndex] || list.trims[0], e = list.engines[t.en], ok = x => !x.en || x.en.includes(t.en);
  const row = r => ({ ...r, v: [!ok(r) || r.not?.some(n => n.en.includes(t.en) && n.lv.includes(t.lv)) ? '–' : r.v[t.lv]] });
  const priced = a => a.map((x, i) => ({ ...x, i, price: at(x.p, t) })).filter(x => ok(x) && x.price !== 'x' && x.price !== 's');
  const options = priced(list.options);
  // "navyše oproti X": cena vyššieho paketu už zahŕňa aj paket X, preto jeho obsah patrí do ponuky
  for (const o of options) {
    const m = o.note.match(/navyše oproti (?:paketu )?(.+)/i); if (!m) continue;
    o.base = options.filter(b => b !== o && m[1].startsWith(b.name)).sort((a, b) => b.name.length - a.name.length)[0];
  }
  for (const o of options) { const seen = new Set([o]); o.all = [...o.items]; for (let b = o.base; b && !seen.has(b); b = b.base) { seen.add(b); o.all.unshift(...b.items); } o.under = [...seen].slice(1); }
  return { ...list, trims: [{ ...t, facts: e.facts, sub: e.sub }], title: `${list.brand} ${carName(list, t)}`, options, colors: priced(list.colors.map(c => ({ ...c, p: c.p.map(v => v === 's' ? 0 : v) }))), equipment: list.equipment.map(row), specs: list.specs.map(r => ({ ...r, v: [r.v[t.en]] })) };
}
const SWAP = ['int', 'kol', 'vol', 'kok', 'kli', 'pre', 'zad', 'tmp'];
/** Prvky auta, ktoré príplatok mení (kolesá, volant, kokpit…). */
export const swaps = o => {
  const out = new Set([o.name, ...(o.all || o.items || [])].filter(x => !/príprava|rezerv/i.test(x)).map(x => /^\d-?ramenný|volant s|vyhrievaný volant/i.test(x) ? 'vol' : fam(x)).filter(f => SWAP.includes(f)));
  if (/^Volanty/.test(o.g) && /interiér|suite|lodge|lounge|loft|L&K/i.test(o.name)) out.add('int');
  return out;
};
/** Vybraný príplatok nahradí rovnaký prvok zo základnej výbavy, aby v ponuke neboli dve sady kolies alebo dva volanty. */
export function withOptions(f, chosen) {
  const out = new Set(chosen.flatMap(o => [...swaps(o)])), long = chosen.find(o => o.code === 'EA9');
  const has = new Set(chosen.flatMap(o => o.all || []));
  return { ...f, equipment: f.equipment.filter(r => !out.has(fam(r.l)) && !has.has(r.l)), warranty: long ? [long.name, ...f.warranty.filter(w => !/^Predĺžen/.test(w))] : f.warranty };
}
/** Hodnota v tabuľke cien ako text a späť. */
export const cellText = (v, eur) => v === 'x' ? '–' : v === 's' ? '●' : v == null ? '' : Array.isArray(v) ? uniq(v).map(q => cellText(q, eur)).join(' / ') : eur(v);
export function cellValue(text, old, parse) {
  const one = s => { s = s.trim(); if (!s) return null; if (/^[-–—x]$/.test(s)) return 'x'; if (/^[●•s]$/i.test(s)) return 's'; const c = parse(s); return c == null ? undefined : c; };
  const a = text.split('/').map(one); if (a.includes(undefined)) return undefined; if (a.length === 1) return a[0];
  const u = Array.isArray(old) ? uniq(old) : []; return u.length === a.length ? old.map(q => a[u.indexOf(q)]) : undefined;
}
