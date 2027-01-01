// Tlačidlo „Aktualizovať cenníky“: pozrie weby značiek, nové cenníky prečíta a uloží pre všetkých.
// Samo uloží len cenník, v ktorom je všetko jasné. Ostatné pripraví a počká, kým ich človek skontroluje.
// zdroje.json = z ktorých súborov sú cenníky v cenniky.json (vyrába nastroje/zdroje.mjs). Cenník z tlačidla si zdroj nesie v poli `zdroj`.
import { WEBY, najdi, naraz } from './weby.js';
import { posun } from './cina-cennik.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const copy = o => JSON.parse(JSON.stringify(o));
const den = (d = new Date()) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
const skD = d => d ? d.split('-').reverse().map(Number).join('. ') : '';
const eur = c => c == null ? 'neuvedené' : (c / 100).toLocaleString('sk-SK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const hex = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
const cakaj = ms => new Promise(r => setTimeout(r, ms));
const appka = document.documentElement.dataset.app, meno = l => `${l.brand} ${l.model}`;
let caka = [], X = null;                                       // cenníky čakajúce na kontrolu; napojenie na appku

async function skus(f, signal) { for (let i = 0; ; i++) { if (signal.aborted) throw { code: 'cancelled' }; try { return await f(); } catch (e) { if (i >= 3 || e?.code === 'sql' || e?.code === 'preč') throw e; await cakaj(600 * (i + 1)); } } }
/** Škoda dovolí čítať priamo, ostatné weby stiahne databáza. */
const priamo = async (u, signal) => { const r = await fetch(u, { signal, credentials: 'omit' }); if (!r.ok) throw { code: r.status === 404 ? 'preč' : 'web', stav: r.status }; return r; };
const cezDb = async (u, od, kolko) => { const r = await window.claude.stiahni(u, od, kolko); if (r.stav === 404) throw { code: 'preč' }; if (r.stav !== 200 && r.stav !== 206) throw { code: 'web', stav: r.stav }; return { ...r, bytes: Uint8Array.from(atob(r.data), c => c.charCodeAt(0)) }; };
const text = signal => u => skus(async () => appka === 'skoda' ? (await priamo(u, signal)).text() : new TextDecoder().decode((await cezDb(u, null)).bytes), signal);
async function pdf(u, signal) {
  let b;
  if (appka === 'skoda') b = await skus(async () => new Uint8Array(await (await priamo(u, signal)).arrayBuffer()), signal);
  else {
    const casti = []; let spolu = 0, celkom = 1;
    while (spolu < celkom) { const r = await skus(() => cezDb(u, spolu), signal); celkom = Number(r.hlavicky['content-range']?.split('/')[1]) || r.bytes.length; if (!r.bytes.length || celkom > 3e7) throw { code: 'web' }; casti.push(r.bytes); spolu += r.bytes.length; }
    b = new Uint8Array(await new Blob(casti).arrayBuffer());
  }
  if (new TextDecoder().decode(b.slice(0, 4)) !== '%PDF') throw { code: 'web' }; return b;
}
const sucasne = lists => lists.filter(l => !l.replacedBy);
const zmenaCeny = (z, l, a, b) => { if ((a ?? null) !== (b ?? null)) z.push({ l, from: a ?? null, to: b ?? null }); };

/** Nový dokument: id podľa dátumu, starý ostáva a bude neplatný, odkedy platí nový. */
function dokument(list, old, zdroj, zmeny, poznamka) {
  const l = copy(list), dnes = den(), lists = X.lists(), zaklad = (old?.id || l.model.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-')).replace(/-\d{4}-\d\d-\d\d(-\d+)?$/, '');
  const novsi = old && l.validFrom > (old.validFrom || ''); let id = old || lists.some(x => x.id === zaklad) ? `${zaklad}-${novsi || !old ? l.validFrom || dnes : dnes}` : zaklad;
  for (let i = 2, z = id; lists.some(x => x.id === id); i++) id = `${z}-${i}`;
  return { ...l, id, ...(old ? { replaces: old.id, platiOd: novsi ? l.validFrom : dnes } : {}), zdroj, zmeny, ...(poznamka ? { poznamka } : {}) };
}

/** Zmeny cien výbav (a pri čínskych značkách aj príplatkov) oproti doterajšiemu cenníku. */
function porovnaj(old, n) {
  const z = [], dvoj = (A, B, f) => { for (const k of new Set([...A.keys(), ...B.keys()])) f(k, A.get(k), B.get(k)); };
  const T = x => new Map(x.trims.map(t => [x.engines ? `${x.engines[t.en].name}, ${t.name}` : t.name, t])), P = x => new Map([...x.options, ...x.colors].map(q => [q.name, q]));
  dvoj(T(old), T(n), (k, a, b) => { zmenaCeny(z, k, a?.price, b?.price); zmenaCeny(z, `${k}, akciová cena`, a?.intro, b?.intro); });
  if (!n.engines) dvoj(P(old), P(n), (k, a, b) => zmenaCeny(z, k, a?.price, b?.price)); return z;
}

async function cina(web, subory, zdroje, v, signal) {
  const videne = new Set(), lists = X.lists().filter(l => l.brand.toLowerCase() === web.meno.toLowerCase());
  await naraz(4, sucasne(lists), async l => {
    const z = l.zdroj || zdroje[l.id]; if (!z) return; const nove = []; let zmena = false;
    for (const s of z) {
      // Premenovaný súbor sa spozná podľa toho, že je na stránke toho istého modelu.
      const zhoda = subory.has(s.k) ? s.k : [...subory].find(([k, f]) => !z.some(y => y.k === k) && k.includes('datasheet') === s.k.includes('datasheet') && f.strany.includes(s.strana) && !Object.values(zdroje).flat().some(y => y.k === k))?.[0];
      if (!zhoda) { v.zmizli.push(meno(l)); zmena = false; nove.length = 0; break; }
      videne.add(zhoda); const f = subory.get(zhoda);
      const hl = await skus(() => cezDb(f.url, 0, 1), signal), dlzka = Number(hl.hlavicky['content-range']?.split('/')[1]) || hl.bytes.length, lm = hl.hlavicky['last-modified'] || '';
      if (zhoda === s.k && f.url === s.url && dlzka === s.dlzka && lm && lm === s.lm) { nove.push({ ...s }); continue; }
      const b = await pdf(f.url, signal), sha = await hex(b); if (sha === s.sha) { nove.push({ ...s, url: f.url, lm }); continue; }
      const doc = await X.openPdf(b); nove.push({ k: zhoda, url: f.url, strana: s.strana, sha, dlzka, lm, text: await X.pdfText(doc), doc }); zmena = true;
    }
    if (!zmena) return;
    const p = posun(l, z.map(s => s.text), nove.map(s => s.text), den()); if (p.rovnaky) { v.rovnake.push(meno(l)); return; }
    const doc = nove.find(s => s.doc).doc, d = dokument(p.list, l, nove.map(({ doc, ...s }) => s), p.zmeny);
    if (p.varovania.length) v.kontrola.push({ list: d, warn: p.varovania, rozdiely: p.rozdiely, doc, text: nove.map(s => s.text).join('\n'), old: l }); else v.ulozit.push(d);
  });
  v.ulozit.sort((a, b) => meno(a).localeCompare(meno(b), 'sk')); v.kontrola.sort((a, b) => meno(a.list).localeCompare(meno(b.list), 'sk'));
  const zname = new Set([...Object.values(zdroje).flat(), ...lists.flatMap(l => l.zdroj || [])].map(s => s.k));
  for (const [k, f] of subory) if (!videne.has(k) && !zname.has(k) && !k.includes('datasheet')) v.neznme.push({ meno: `${web.meno}: ${k.split('/')[1]}`, url: f.url });
}

async function skoda(web, subory, zdroje, v, signal) {
  const { geometry, parseList, parseTech, build } = X.skoda, tech = new Map(), videne = new Set(), cennik = k => /_cennik\.pdf$/.test(k);
  const strany = async (b, co) => { const doc = await X.openPdf(b.slice()), a = []; for (let i = 1; i <= doc.numPages; i++) { if (signal.aborted) throw { code: 'cancelled' }; a.push(await geometry(doc, i)); } return { doc, a }; };
  const lists = X.lists(), praca = [];
  for (const l of sucasne(lists)) {
    const z = l.zdroj || zdroje[l.id]; if (!z) continue; const s = z.map(x => ({ ...x, url2: subory.get(x.k)?.url })); s.forEach(x => videne.add(x.k));
    if (!s[0].url2) { v.zmizli.push(meno(l)); continue; } if (s.some(x => x.url2 && x.url2 !== x.url)) praca.push({ l, z: s });
  }
  const zname = new Set(lists.flatMap(l => l.zdroj || zdroje[l.id] || []).map(s => s.k));
  for (const [k, f] of subory) if (cennik(k) && !zname.has(k)) { const t = k.replace('_cennik', '_technickeudaje'); praca.push({ l: null, z: [{ k, url2: f.url }, ...(subory.has(t) ? [{ k: t, url2: subory.get(t).url }] : [])] }); }
  for (const [i, { l, z }] of praca.entries()) {
    X.krok(30 + 65 * i / praca.length, `Čítam cenník ${l ? meno(l) : z[0].k.split('/')[1]}…`);
    const nove = []; let zmena = false, hl;
    for (const s of z) {
      const url = s.url2 || s.url, ma = tech.get(url); if (ma) { nove.push({ k: s.k, url, sha: ma.sha, a: ma.a }); zmena ||= ma.sha !== s.sha; continue; }
      const b = await pdf(url, signal), sha = await hex(b); zmena ||= sha !== s.sha; const p = await strany(b); if (cennik(s.k)) hl = p.doc; else tech.set(url, { sha, a: p.a }); nove.push({ k: s.k, url, sha, a: p.a });
    }
    if (!zmena) continue;
    let r; try { r = build(parseList(nove[0].a), nove[1] ? parseTech(nove[1].a) : null); if (!r.list.engines.length || !r.list.levels.length) throw 0; } catch (e) { console.warn(e); v.neznme.push({ meno: l ? meno(l) : z[0].k.split('/')[1], url: nove[0].url, zle: true }); continue; }
    const old = l || sucasne(lists).find(x => x.model === r.list.model), n = r.list, warn = [...r.warn], zmeny = [];
    n.url = nove[0].url; if (!nove[1]) warn.push('K cenníku nie sú na webe technické údaje.');
    if (old) {
      n.photos = old.photos; n.photoBody = old.photoBody || ''; for (const c of n.colors) { const q = old.colors.find(q => q.name === c.name); if (q?.photo) c.photo = q.photo; }
      if (n.model !== old.model) warn.push(`V PDF je model ${n.model}, doteraz to bol ${old.model}.`);
      zmeny.push(...porovnaj(old, n)); for (const z of zmeny) if (!/akciová cena$/.test(z.l) && z.from && z.to && Math.abs(z.from - z.to) > z.from * .3) warn.push(`Cena ${z.l} sa zmenila o viac ako 30 %.`);
      if (n.trims.some(t => t.price == null)) warn.push('Niektorej výbave chýba v cenníku cena.');
    } else warn.push('Nový model. V ponuke bude bez fotky, kým ju správca nepridá.');
    const P = x => new Map([...x.options, ...x.colors].map(q => [`${q.name}|${q.code || ''}`, JSON.stringify(q.p)])), pa = old ? P(old) : new Map(), pb = P(n), ine = old ? [...new Set([...pa.keys(), ...pb.keys()])].filter(k => pa.get(k) !== pb.get(k)).length : 0;
    const bez = ({ id, zdroj, zmeny, cas, auto, replaces, platiOd, replacedBy, replacedFrom, url, poznamka, ...x }) => JSON.stringify(x, (_, o) => o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).sort(([a], [b]) => a < b ? -1 : 1)) : o);
    if (old && bez(copy(old)) === bez(copy(n))) { v.rovnake.push(meno(old)); continue; }
    const d = dokument(n, old, nove.map(({ a, ...s }) => s), zmeny, ine ? `Zmenené príplatky a farby: ${ine}.` : old && !zmeny.length ? 'Ceny výbav ostali rovnaké, zmenili sa iné údaje.' : '');
    if (warn.length) v.kontrola.push({ list: d, warn, rozdiely: [], doc: hl, text: await X.pdfText(hl), old }); else v.ulozit.push(d);
  }
}

async function spusti() {
  if (X.busy()) return; const signal = X.zacni('Pozerám weby značiek…'); caka = [];
  const v = { ulozit: [], kontrola: [], ulozene: [], neulozene: [], rovnake: [], zmizli: [], neznme: [], chyby: [], sql: false }; let koniec = false;
  try {
    const r = await fetch('zdroje.json', { cache: 'no-cache' }); if (!r.ok) throw { code: 'web' }; const zdroje = (await r.json()).lists; await X.obnov();
    for (const [i, w] of WEBY[appka].entries()) {
      const od = 100 * i / WEBY[appka].length, diel = 95 / WEBY[appka].length, c = { ...v, ulozit: [], kontrola: [], rovnake: [], zmizli: [], neznme: [] };
      X.krok(od + 3, `Pozerám web ${w.meno}…`);
      try {
        const s = await najdi(w, text(signal), p => X.krok(od + 3 + p * diel / 3, `Pozerám web ${w.meno}…`)); X.krok(od + diel / 2, `Porovnávam cenníky ${w.meno}…`);
        await (appka === 'skoda' ? skoda : cina)(w, s, zdroje, c, signal); for (const k of ['ulozit', 'kontrola', 'rovnake', 'zmizli', 'neznme']) v[k].push(...c[k]);
      } catch (e) { if (signal.aborted || e?.code === 'cancelled') throw { code: 'cancelled' }; console.error(e); if (e?.code === 'sql') { v.sql = true; break; } v.chyby.push(w.meno); }
    }
    X.krok(97, 'Ukladám…');
    for (const d of v.ulozit) try { await window.claude.pridajCennik(d); v.ulozene.push(d); } catch (e) { console.error(e); if (e?.code === 'sql') { v.sql = true; break; } v.neulozene.push(d); }
    if (v.ulozene.length) await X.obnov();
    caka = v.kontrola; koniec = true;
  } catch (e) { console.error(e); X.hotovo(); X.notice(e?.code === 'cancelled' ? 'Kontrola je zastavená, nič sa nezmenilo.' : 'Kontrola sa nepodarila. Skontroluj internet a skús to znova.', e?.code !== 'cancelled'); }
  if (koniec) { X.hotovo(); vysledok(v); }
}

const zmenyHtml = z => z.length ? `<ul>${z.map(c => `<li><span>${esc(c.l)}</span><span><s>${esc(eur(c.from))}</s> <b>${esc(eur(c.to))}</b></span></li>`).join('')}</ul>` : '';
const plati = l => `platí od ${skD(l.validFrom)}${l.validTo ? ` do ${skD(l.validTo)}` : ''}`;
function vysledok(v) {
  const skoncene = sucasne(X.lists()).filter(l => l.validTo && l.validTo < den() && !v.kontrola.some(k => k.old?.id === l.id)), nic = !v.ulozene.length && !v.kontrola.length && !v.neznme.length && !v.zmizli.length && !v.chyby.length && !v.sql && !v.neulozene.length;
  const d = document.createElement('dialog'); d.className = 'upd'; d.setAttribute('aria-labelledby', 'akth');
  d.innerHTML = `<h2 id="akth">${v.ulozene.length ? 'Cenníky sú aktualizované' : v.sql || v.chyby.length ? 'Kontrola nie je úplná' : nic ? 'Nové cenníky nie sú' : 'Kontrola cenníkov'}</h2><div class="ub">
  ${v.sql ? '<p class="note">V databáze ešte chýba nastavenie pre toto tlačidlo. Správca appky musí v Supabase spustiť súbor aktualizacia.sql.</p>' : ''}
  ${v.chyby.length ? `<p class="note">Nepodarilo sa skontrolovať: ${esc(v.chyby.join(', '))}. Skús to o chvíľu znova.</p>` : ''}
  ${v.neulozene.length ? `<p class="note">Nepodarilo sa uložiť: ${esc(v.neulozene.map(meno).join(', '))}. Skús to znova.</p>` : ''}
  ${nic ? '<p>Na weboch značiek sú rovnaké cenníky ako v appke.</p>' : ''}
  ${v.ulozene.length ? `<h3>Nahrané</h3>${v.ulozene.map(l => `<div class="u"><strong>${esc(meno(l))}</strong> <small>${esc(plati(l))}</small>${zmenyHtml(l.zmeny)}${l.poznamka ? `<p class="hint">${esc(l.poznamka)}</p>` : l.zmeny.length ? '' : '<p class="hint">Ceny ostali rovnaké, zmenila sa platnosť.</p>'}</div>`).join('')}` : ''}
  ${v.kontrola.length ? `<h3>Treba skontrolovať</h3><p>Tu sa zmenilo aj niečo, čo appka nevie určiť naisto. Kým ich neskontroluješ a neuložíš, platia doterajšie cenníky.</p>${v.kontrola.map(k => `<div class="u"><strong>${esc(meno(k.list))}</strong> <small>${esc(plati(k.list))}</small></div>`).join('')}` : ''}
  ${v.neznme.length ? `<h3>Appka ich nevie prečítať</h3><p>Doplní ich týždenná kontrola.</p>${v.neznme.map(k => `<div class="u"><a href="${esc(k.url)}" target="_blank" rel="noopener">${esc(k.meno)}</a></div>`).join('')}` : ''}
  ${v.zmizli.length ? `<h3>Cenník už nie je na webe</h3><p>${esc(v.zmizli.join(', '))}. V appke ostáva.</p>` : ''}
  ${skoncene.length && !v.sql ? `<details class="u"><summary>Skončila platnosť, nový cenník na webe zatiaľ nie je (${skoncene.length})</summary><p>${skoncene.map(l => `${esc(meno(l))}, platil do ${esc(skD(l.validTo))}`).join('<br>')}</p></details>` : ''}
  </div><div class="bar"><button class="main" autofocus>${v.kontrola.length ? 'Ísť na kontrolu' : 'Rozumiem'}</button></div>`;
  d.onclick = e => { if (e.target.closest('button')) d.close(); }; d.onclose = () => { d.remove(); X.zobraz(); document.querySelector('#aktcaka')?.scrollIntoView({ block: 'nearest' }); };
  if (v.ulozene.length) try { localStorage.setItem(`cenniky-videne-${appka}`, new Date().toISOString()); } catch { }
  document.body.append(d); d.showModal(); d.querySelector('.ub').scrollTop = 0; X.zobraz();
}

/** Časť stránky Cenníky. */
export const panel = () => `<div class="bar"><button type="button" class="main" id="akt">Aktualizovať cenníky</button></div><p class="hint">Stlač, keď vieš, že vyšiel nový cenník. Appka ho stiahne z webu značky a nahrá pre všetkých. Starý ostane medzi neplatnými.</p>
  ${caka.length ? `<div id="aktcaka"><h2>Čakajú na kontrolu</h2>${caka.map((k, i) => `<div class="item"><div><strong>${esc(meno(k.list))}</strong><br><small>${esc(plati(k.list))}</small></div><button type="button" class="main" data-akt="${i}">Skontrolovať</button></div>`).join('')}</div>` : ''}`;
export function napoj(x) {
  X = x; const b = document.querySelector('#akt'); if (!b) return; b.disabled = !!X.busy(); b.onclick = spusti;
  document.querySelectorAll('[data-akt]').forEach(b => b.onclick = () => { const k = caka[b.dataset.akt]; X.skontroluj({ list: copy(k.list), text: k.text, doc: k.doc, warn: k.warn, rozdiely: k.rozdiely, old: k.old, photos: (k.list.photos || []).map(p => ({ src: p, on: true })), auto: async l => { const d = dokument(l, k.old, l.zdroj, k.old ? porovnaj(k.old, l) : [], l.poznamka); await window.claude.pridajCennik(d); caka = caka.filter(y => y !== k); await X.obnov(); return d; } }); });
}
/** Čo sa v PDF zmenilo, nad formulárom kontroly. */
export const upozornenia = d => d?.auto ? `${X?.skoda ? '' : `<div class="note"><b>Skontroluj:</b><br>${(d.warn || []).map(esc).join('<br>')}</div>`}${d.list.zmeny?.length ? `<p><b>Zmenené ceny, už sú doplnené:</b></p><div class="u">${zmenyHtml(d.list.zmeny)}</div>` : ''}${d.rozdiely?.length ? `<details open><summary>Zmenené riadky v PDF (${d.rozdiely.length})</summary><p class="hint">− bolo v starom cenníku, + je v novom.</p><div class="rozd">${d.rozdiely.map(r => `<div class="${r.z === '+' ? 'n' : 's'}"><span>${r.z}</span> ${esc(r.t)}</div>`).join('')}</div></details>` : ''}` : '';
