// Nový cenník Dongfeng, Forthing a Hongqi podľa doterajšieho: nové ceny a dátumy nájde v texte PDF, všetko ostatné prevezme.
// Nič neháda. Čo sa v PDF zmenilo inak, vráti vo `varovania` a cenník musí skontrolovať človek.
const SUMA = /(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[.,](\d{2}))?\s*(?:EUR|€)/g;
const sumy = r => [...r.matchAll(SUMA)].map(m => Number(m[1].replace(/\D/g, '')) * 100 + Number(m[2] || 0));
const norm = s => s.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim();
const popis = r => norm(r.replace(SUMA, ' ').replace(/[*¹²]/g, ' ')).toLowerCase();
const iso = (d, m, r) => `${r}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
const DATUM = /(\d{1,2})\.\s?(\d{1,2})\.\s?(20\d{2})/g;
const datumy = r => [...r.matchAll(DATUM)].map(m => iso(m[1], m[2], m[3]));
const skD = d => d.split('-').reverse().map(Number).join('. ');
const AKCIA = /akciov|uvádzac|zvýhodnen|akcia|zľav/i;
const rovnake = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Platnosť, ceny výbav v poradí stĺpcov (riadkov pri Hongqi) a akcia. `cenove` = čísla riadkov, ktoré sú tým vysvetlené. */
export function citaj(text, n) {
  const r = text.split('\n'), cenove = new Set(), out = { platnost: null, cista: [], cena: [], akcia: null, akciaText: '', akciaDo: '', cenove, chyby: [] };
  const p = r.findIndex(x => /platný od/i.test(x));
  if (p >= 0) { const d = datumy(r[p]); out.platnost = [d[0] || '', d[1] || '']; cenove.add(p); } else out.chyby.push('V PDF som nenašiel dátum platnosti.');
  // Úvodná strana bez cien je len plagát akcie.
  const prva = r.findIndex((x, i) => i > 0 && /=== STRANA 2/.test(x)), plagat = prva > 0 && !r.slice(0, prva).some(x => /Cenníková cena/i.test(x)) ? prva : 0;
  for (let i = 0; i < plagat; i++) cenove.add(i);
  const verzie = r.findIndex(x => /Verzia\s+Cenníková cena bez DPH/i.test(x));
  if (verzie >= 0) {                                           // Hongqi: riadok = výbava, pri akcii je akciová cena pred cenníkovou
    const koniec = r.findIndex((x, i) => i > verzie && /Príplatková výbava|Záruka/i.test(x)), blok = r.slice(verzie + 1, koniec);
    out.mena = []; const akcia = [];
    for (let i = verzie; i < koniec; i++) cenove.add(i);
    for (const x of blok) { const s = sumy(x); if (s.length === 2) { out.cista.push(s[0]); out.cena.push(s[1]); akcia.push(null); } else if (s.length === 4) { out.cista.push(s[1]); out.cena.push(s[3]); akcia.push(s[2]); } else { if (s.length > 1) out.chyby.push(`Nejasný riadok s cenou: ${norm(x)}`); continue; } out.mena.push(popis(x)); }
    if (akcia.some(x => x != null)) { out.akcia = akcia; const t = blok.find(x => /\*?\s*Akciová cena/i.test(x)); out.akciaText = t ? norm(t).replace(/^\*?\s*Akciová cena\s*/i, '').replace(/^\((.*)\)$/, '$1').replace(/^platí /i, '') : ''; }
    for (let i = 0; i < verzie; i++) if (/€/.test(r[i])) cenove.add(i);
  } else {                                                     // Dongfeng, Forthing: stĺpec = výbava, riadky bez DPH, s DPH, akciová
    const i0 = r.findIndex((x, i) => i >= plagat && sumy(x).length); let stav = 0, posl = -1;
    for (let i = i0; i >= 0 && i < r.length && stav < 3; i++) {
      const s = sumy(r[i]); if (!s.length) { if (/Príplatk/i.test(r[i]) || i > posl + 4 && posl >= 0) break; continue; }
      const okolo = [popis(r[i]), ...(popis(r[i]).length > 3 ? [] : [popis(r[i - 1] || ''), popis(r[i + 1] || '')])].join(' ');
      if (stav < 2) { if (s.length !== n) { out.chyby.push('Počet cien v PDF nesedí s počtom výbav.'); break; } if (stav) out.cena = s; else out.cista = s; stav++; posl = i; cenove.add(i); if (popis(r[i]).length <= 3) cenove.add(i - 1); }
      else if (AKCIA.test(okolo)) { if (s.length !== n) out.chyby.push('Akciová cena nie je uvedená pri každej výbave.'); else out.akcia = s; stav = 3; posl = i; cenove.add(i); if (popis(r[i]).length <= 3) cenove.add(i - 1); }
      else break;
    }
    if (out.akcia) {                                           // podmienka akcie: v zátvorke, pod cenou alebo priamo v názve riadku
      for (let i = posl + 1; i < Math.min(posl + 3, r.length); i++) if (/^\s*\(akcia|pre prvých/i.test(r[i])) { cenove.add(i); const c = r[i].trim().split(/\s{3,}/); out.akciaText = c.length === n && n > 1 ? c.map(norm) : norm(r[i]).replace(/^\((.*)\)$/, '$1'); break; }
      if (!out.akciaText) out.akciaText = norm(r[posl]).match(/pre prvých \d+ zákazníkov/i)?.[0] || '';
    }
  }
  const t = [out.akciaText].flat().join(' '); if (out.akcia && /\d\.\s?(?:do|-|–|až)|do \d/i.test(t)) out.akciaDo = datumy(t).pop() || '';
  return out;
}

/** Riadky, ktoré pribudli a zmizli. */
function rozdiel(a, b) {
  const m = new Map(); for (const x of a) m.set(x, (m.get(x) || 0) + 1);
  const nove = b.filter(x => { const k = m.get(x) || 0; if (k) m.set(x, k - 1); return !k; }); return { nove, stare: [...m].flatMap(([x, k]) => Array(k).fill(x)) };
}
/** stare, nove = texty PDF (cenník, pri Hongqi aj technické údaje) v rovnakom poradí. */
export function posun(old, stare, nove, dnes) {
  const l = JSON.parse(JSON.stringify(old)), varovania = [], zmeny = [], n = l.trims.length;
  for (const k of ['replaces', 'replacedBy', 'replacedFrom', 'pdf', 'auto', 'zdroj', 'zmeny', 'cas', 'platiOd']) delete l[k];
  const A = citaj(stare[0], n), B = citaj(nove[0], n), zmena = (kde, from, to) => { if (from !== to) zmeny.push({ l: kde, from: from ?? null, to: to ?? null }); };
  varovania.push(...B.chyby);
  const ceny = old.trims.map(t => t.price), ciste = old.trims.map(t => t.priceNet), vTomIstom = A.mena && B.mena ? rovnake(A.mena, B.mena) : true;
  if (!rovnake(A.cena, ceny) || !rovnake(A.cista, ciste)) varovania.push('Doterajší cenník sa s týmto PDF nedá spoľahlivo porovnať. Skontroluj ceny výbav.');
  if (B.cena.length !== n || B.cista.length !== n || !vTomIstom) varovania.push('Zmenili sa výbavy alebo ich počet. Skontroluj názvy a ceny výbav.');
  else l.trims.forEach((t, i) => {
    zmena(t.name, t.price, B.cena[i]); if (Math.abs(B.cena[i] - t.price) > t.price * .3) varovania.push(`Cena ${t.name} sa zmenila o viac ako 30 %.`);
    t.price = B.cena[i]; t.priceNet = B.cista[i];
    if (Math.abs(t.priceNet * (100 + l.vat) / 100 - t.price) > 150 && (t.price !== ceny[i] || t.priceNet !== ciste[i])) varovania.push(`Pri výbave ${t.name} nesedí cena bez DPH s cenou s DPH.`);
  });
  const plati = B.akcia && !(B.akciaDo && B.akciaDo < dnes);
  if (B.cena.length === n) l.trims.forEach((t, i) => {
    const akc = plati && B.akcia.length === n && B.akcia[i] < t.price ? B.akcia[i] : null, txt = x => Array.isArray(x) ? x[i] : x;
    zmena(`${t.name}, akciová cena`, t.intro, akc); if (akc == null) t.introNote = ''; else if (t.intro == null || txt(A.akciaText) !== txt(B.akciaText)) t.introNote = txt(B.akciaText);
    t.intro = akc; if (akc != null && !t.introNote) varovania.push(`Pri akciovej cene ${t.name} nie je jasná podmienka.`);
  });
  if (B.platnost) { [l.validFrom, l.validTo] = B.platnost; if (!l.validFrom) varovania.push('Chýba dátum, od kedy cenník platí.'); }
  // Príplatky a farby: suma sa hľadá v riadku s rovnakým popisom na rovnakom mieste.
  const ra = stare[0].split('\n'), rb = nove[0].split('\n'), okA = new Set(A.cenove), okB = new Set(B.cenove), mapa = new Map();
  // Suma bez popisu (viacriadkový názov) sa pozná podľa riadku nad ňou a pod ňou.
  const meno = (r, i) => popis(r[i]) || `${popis(r[i - 1] || '')} | ${popis(r[i + 1] || '')}`;
  ra.forEach((x, i) => { const s = sumy(x), d = meno(ra, i); if (!s.length || okA.has(i)) return; const j = rb.findIndex((y, k) => !okB.has(k) && sumy(y).length === s.length && meno(rb, k) === d); if (j < 0) return; okA.add(i); okB.add(j); const t = sumy(rb[j]); s.forEach((v, k) => mapa.set(v, (mapa.get(v) || new Set()).add(t[k]))); });
  for (const o of [...l.options, ...l.colors]) if (o.price) {
    const t = mapa.get(o.price);
    if (!t) varovania.push(`Príplatok ${o.name} (${o.price / 100} €) som v novom PDF nenašiel.`);
    else if (t.size > 1) varovania.push(`Príplatok ${o.name} sa nedá jednoznačne priradiť. Skontroluj cenu.`);
    else { const c = [...t][0]; zmena(o.name, o.price, c); if (o.price !== c && 'why' in o) o.why = 'Príplatok podľa cenníka.'; o.price = c; }
  }
  // Všetko ostatné musí byť v PDF rovnaké, inak rozhodne človek.
  const zvysok = (r, ok) => r.filter((x, i) => !ok.has(i) && !/^=== STRANA/.test(x)).map(norm).filter(Boolean);
  const d = rozdiel([...zvysok(ra, okA), ...stare.slice(1).flatMap(t => zvysok(t.split('\n'), new Set()))], [...zvysok(rb, okB), ...nove.slice(1).flatMap(t => zvysok(t.split('\n'), new Set()))]);
  const rozdiely = [...d.stare.map(t => ({ z: '−', t })), ...d.nove.map(t => ({ z: '+', t }))];
  if (rozdiely.length) varovania.push('V PDF sa zmenilo aj niečo iné ako cena a platnosť. Porovnaj riadky nižšie a uprav, čo treba.');
  const ine = JSON.stringify([old.validFrom, old.validTo || '']) !== JSON.stringify([l.validFrom, l.validTo || '']);
  return { list: l, varovania, zmeny, rozdiely, rovnaky: !rozdiely.length && !zmeny.length && !ine && !varovania.length };
}
