import { parseEur, eur, eurInput, pct, compute } from './pricing.js';
import { openPdf, pdfText, pdfPhotos, pageCanvas, extract, verifier } from './extract.js';
import { buildPdf, quoteModel, skDate } from './quote-pdf.js';
import { loadUpdates, popup, checkLine, bindCheckLine } from './updates.js';
import { panel as aktPanel, napoj as aktNapoj, upozornenia as aktUpozornenia } from '../spolocne/aktualizacia.js';
import { geometry } from './geom.js';
import { parseList, parseTech, build, flat, withOptions, swaps, cellText, cellValue } from './skoda.js';

const $ = s => document.querySelector(s), main = $('#main');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const today = (add = 0) => { const d = new Date(); d.setDate(d.getDate() + add); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
const copy = o => JSON.parse(JSON.stringify(o));
const use = n => (window.claude?.use ? window.claude.use(n) : Promise.resolve(null)).catch(() => null);
let db = null, assets = null, sample = null, downloads = null;
let lists = null, quotes = [], dealer = {};
let draft = null, busy = null, form = null, current = null;

let noticeT;
function notice(text, bad) { clearTimeout(noticeT); $('#notice').innerHTML = text ? `<p class="${bad ? 'e' : ''}">${esc(text)}</p>` : ''; if (text && !bad) noticeT = setTimeout(() => notice(''), 7000); }
const ACCENT = '#0e3a2f';
const blobUrl = id => window.claude.obrazok(id);
const readUrl = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });

/** Obrázok ako data URL pre PDF; ratio oreže na stred. */
async function toData(src, maxW, ratio, type = 'image/jpeg') {
  const i = new Image(); i.src = src; await i.decode();
  let w = i.naturalWidth, h = i.naturalHeight, sx = 0, sy = 0;
  if (ratio) { if (w / h < ratio) { const n = w / ratio; sy = (h - n) / 2; h = n; } else { const n = h * ratio; sx = (w - n) / 2; w = n; } }
  const c = document.createElement('canvas'), k = Math.min(1, maxW / w); c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext('2d'); if (type === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
  g.drawImage(i, sx, sy, w, h, 0, 0, c.width, c.height); return c.toDataURL(type, .88);
}
const photoCache = new Map();
async function pdfOf(q) {
  const images = {}; let lost = false;
  if (q.photo) {
    try { if (!photoCache.has(q.photo)) photoCache.set(q.photo, await toData(blobUrl(q.photo), 1600, 176 / 69)); images.photo = photoCache.get(q.photo); } catch { lost = true; }
  }
  if (q.dealer.logo) images.logo = q.dealer.logo;
  return { blob: await buildPdf(q, images, ACCENT), lost };
}
let previewN = 0;
async function preview(q, box) {
  const n = ++previewN;
  try {
    const { blob } = await pdfOf(q), doc = await openPdf(new Uint8Array(await blob.arrayBuffer())), cs = [];
    for (let i = 1; i <= doc.numPages; i++) { cs.push(await pageCanvas(doc, i, Math.min(1400, Math.round(box.clientWidth * (devicePixelRatio || 1))) || 600)); if (n !== previewN) return; }
    cs.forEach((c, i) => { c.setAttribute('role', 'img'); c.setAttribute('aria-label', `Náhľad ponuky, strana ${i + 1}`); });
    if (n === previewN && box.isConnected) box.replaceChildren(...cs);
  } catch (e) { console.error(e); if (n === previewN) box.innerHTML = '<p>Náhľad sa nepodarilo vytvoriť. Skús obnoviť stránku.</p>'; }
}
async function save(q) {
  const { blob, lost } = await pdfOf(q);
  if (!downloads) throw { code: 'unavailable' };
  await downloads.save({ filename: `${q.no} ${q.title}${q.customer.name ? ' ' + q.customer.name : ''}.pdf`.replace(/[\\/:*?"<>|]/g, '-'), data: blob });
  return lost;
}
const saveError = e => e?.code === 'db' ? 'Ponuka sa neuložila, preto sa ani nestiahla. Skontroluj internet a skús to znova.' : 'PDF sa nepodarilo vytvoriť. Skús to znova.';

/* ---------- Nová ponuka ---------- */
const newForm = list => ({ listId: list?.id ?? '', trim: 0, color: '', opts: {}, ask: {}, extras: [], discounts: [], final: '', name: '', addr: '', contact: '', date: today(), validTo: today(dealer.days || 14), photo: list?.photos?.[0] || '' });
const replaced = l => !!l.replacedBy && (l.replacedFrom || '') <= today() && lists.some(x => x.id === l.replacedBy);
const expired = l => (l.validTo && l.validTo < today()) || replaced(l);
const listName = l => l.model.trim();
const curList = () => lists.find(l => l.id === form.listId);
/** Cenník zúžený na jednu motorizáciu a výbavu; farby a príplatky si držia pôvodné poradie v poli i. */
const view = (l, k) => l.kind === 'skoda' ? flat(l, k) : { ...l, title: `${l.brand} ${l.model} ${l.trims[k].name}`, trims: [l.trims[k]], colors: l.colors.map((c, i) => ({ ...c, i })), options: l.options.map((o, i) => ({ ...o, i })).filter(o => !o.trims?.length || o.trims.includes(l.trims[k].name)), equipment: l.equipment.map(r => ({ ...r, v: [r.v[k]] })), specs: l.specs.map(r => ({ ...r, v: [r.v[k]] })) };
const optName = o => `${/paket/i.test(o.g || '') && !/paket|balík/i.test(o.name) ? 'Paket ' : ''}${o.name}${o.code ? ` (${o.code})` : ''}`;
/** Výber zapísaný menami, aby sa uložená ponuka po výmene cenníka neotvorila s inými príplatkami. */
const optKey = o => [o.g, o.name, o.code].join('|');
function pack(f, l) { const t = l.trims[f.trim]; return { ...copy(f), names: { trim: [l.engines?.[t.en]?.name || '', t.name], color: l.colors[f.color]?.name || '', opts: Object.keys(f.opts).filter(i => f.opts[i]).map(i => [optKey(l.options[i]), f.ask['o' + i] || '']), ask: f.ask['c' + f.color] || '' } }; }
function unpack(f, l) {
  if (!f.discounts) { // staršie ponuky mali jednu zľavu alebo výslednú cenu
    f = { ...f, discounts: f.value && f.mode !== 'final' ? [{ name: '', type: f.mode, value: f.value }] : [], final: f.mode === 'final' ? f.value || '' : '' }; delete f.mode; delete f.value;
  }
  if (!f.names) return { f, lost: [] }; const n = f.names, lost = [], r = { ...copy(f), opts: {}, ask: {}, color: '' };
  const k = l.trims.findIndex(t => (l.engines?.[t.en]?.name || '') === n.trim[0] && t.name === n.trim[1]); if (k < 0) { lost.push(n.trim.filter(Boolean).join(', ')); r.trim = 0; } else r.trim = k;
  if (n.color) { const c = l.colors.findIndex(c => c.name === n.color); if (c < 0) lost.push(n.color); else { r.color = String(c); if (n.ask) r.ask['c' + c] = n.ask; } }
  for (const [key, ask] of n.opts) { const i = l.options.findIndex(o => optKey(o) === key); if (i < 0) lost.push(key.split('|')[1]); else { r.opts[i] = true; if (ask) r.ask['o' + i] = ask; } }
  delete r.names; return { f: r, lost };
}
const colorName = c => `${c.kind || 'Farba'} ${c.name}`;
function nextNo() {
  const y = form.date.slice(0, 4) || today().slice(0, 4);
  return `CP-${y}-${String(Math.max(0, ...quotes.filter(q => q.no?.startsWith(`CP-${y}-`)).map(q => Number(q.no.split('-')[2]) || 0)) + 1).padStart(4, '0')}`;
}
function state() {
  const L = curList(), l = view(L, form.trim), t = l.trims[0], lines = [{ name: `Cenníková cena ${l.title}`, cents: t.price }], chosen = [], picked = [];
  const c = l.colors.find(c => String(c.i) === form.color);
  if (c) { const cents = c.price ?? parseEur(form.ask['c' + c.i]); lines.push({ name: colorName(c), cents }); if (cents !== 0) chosen.push(colorName(c)); }
  for (const o of l.options) if (form.opts[o.i]) { lines.push({ name: optName(o), cents: o.price ?? parseEur(form.ask['o' + o.i]) }); picked.push(o); const all = o.all || []; chosen.push(optName(o) + (all.length ? ': ' + all.join('; ') : '')); }
  for (const x of form.extras) if (x.name.trim() || x.price) { lines.push({ name: x.name.trim() || 'Príplatok', cents: parseEur(x.price) }); chosen.push(x.name.trim() || 'Príplatok'); }
  const promo = t.intro != null && t.price != null && t.intro < t.price ? t.price - t.intro : 0;
  for (const d of form.discounts) if (d.auto) d.value = promo ? eurInput(promo) : '';
  const r = compute({ lines, discounts: form.discounts, final: form.final, vat: l.vat });
  const q = r.final == null ? null : quoteModel({ list: withOptions(l, picked), trimIndex: 0, lines, result: r, color: c?.name, chosen, no: current || nextNo(), date: form.date, validTo: form.validTo,
    customer: { name: form.name.trim(), addr: form.addr.trim(), contact: form.contact.trim() }, dealer: { name: dealer.name || '', person: window.claude.predajca(form.predajca).meno, contact: window.claude.predajca(form.predajca).kontakt, logo: dealer.logo || '' }, photo: form.photo });
  return { l, t, c, r, q, picked, promo };
}
/** Na čo si dať pozor pri kombinácii príplatkov. Podmienky cenníka sa len pripomenú, appka ich nevyhodnocuje. */
function clashes(picked) {
  const out = [], A = { kol: 'dve sady kolies', int: 'dva interiéry', vol: 'dva volanty' };
  for (const o of picked) { const b = o.under?.find(u => picked.includes(u)); if (b) out.push(`${optName(o)} už zahŕňa ${optName(b)}, zákazník by platil dvakrát.`); if (o.until && form.date > o.until) out.push(`${o.name}: akciová cena platila do ${skDate(o.until)}. Over ju.`); }
  for (const k in A) { const a = picked.filter(o => (k !== 'vol' || !o.all?.length) && swaps(o).has(k)); if (a.length > 1) out.push(`Vybrané sú ${A[k]}: ${a.map(optName).join(' a ')}.`); }
  const n = picked.filter(o => /\bs (paket\S* )?([A-Z0-9]{3}\b|Loft)/.test(o.note || '')); if (n.length) out.push(`Over podmienky z cenníka: ${n.map(o => `${optName(o)} – ${o.note}`).join(' | ')}`);
  return out;
}
function viewQuote() {
  if (!lists.length) { main.innerHTML = `<h1>Začni cenníkom</h1><p>Nahraj PDF cenník auta. Appka z neho vytiahne výbavy, ceny a parametre a ty ich pred použitím skontroluješ.</p><a class="btn main" href="#cenniky">Nahrať cenník</a>`; return; }
  if (!form || !curList()) form = newForm(lists.find(l => !expired(l)) || lists[0]);
  const l = curList(); if (!l.trims[form.trim]) form.trim = 0;
  main.innerHTML = `<h1>Nová ponuka</h1><div class="two"><form id="qf" novalidate>
  <div id="warns"></div><h2>Auto</h2><div class="g2">
  <label${l.engines ? '' : ' style="grid-column:1/-1"'}>Model<select id="f-list">${[['', x => !expired(x)], ['Neplatné cenníky', expired]].map(([g, ok]) => { const a = lists.filter(ok), h = a.map(x => `<option value="${esc(x.id)}"${x.id === l.id ? ' selected' : ''}>${esc(listName(x))}${g || lists.some(y => y !== x && !expired(y) && y.model === x.model) ? `, od ${esc(skDate(x.validFrom))}` : ''}</option>`).join(''); return g && a.length ? `<optgroup label="${g}">${h}</optgroup>` : h; }).join('')}</select></label>
  ${l.engines ? `<label>Výbava<select id="f-lv">${l.trims.map((t, i) => t.en === l.trims[form.trim].en ? `<option value="${i}"${i === form.trim ? ' selected' : ''}>${esc(t.name)}, ${t.price == null ? 'bez ceny' : esc(eur(t.price))}</option>` : '').join('')}</select></label>
  <label style="grid-column:1/-1">Motorizácia<select id="f-en">${l.engines.map((e, i) => l.trims.some(t => t.en === i) ? `<option value="${i}"${i === l.trims[form.trim].en ? ' selected' : ''}>${esc(e.name)}</option>` : '').join('')}</select></label></div>` : `<label style="grid-column:1/-1">Výbava<select id="f-trim">${l.trims.map((t, i) => `<option value="${i}"${i === form.trim ? ' selected' : ''}>${esc(t.name)}, ${t.price == null ? 'bez ceny' : esc(eur(t.price))}</option>`).join('')}</select></label></div>`}
  <label style="margin-top:12px">Farba<select id="f-color"></select></label><div id="askc"></div>
  <h2>Príplatky</h2><label>Hľadať v príplatkoch<input type="search" id="ofind" autocomplete="off" placeholder="Názov alebo kód, napr. ťažné alebo PLM" value="${esc(find)}"></label><div id="opts"></div><div id="clash"></div><div id="extras"></div><button type="button" class="link" id="addx">Pridať vlastný príplatok</button>
  <h2>Zľavy</h2><p class="hint">Pridaj ich, koľko treba. Percentá sa rátajú z cenníkovej ceny s príplatkami a všetky zľavy sa sčítajú.</p><div id="discs"></div><div class="bar" style="margin:10px 0 0"><button type="button" id="addd">Pridať zľavu</button><button type="button" id="useintro" hidden></button></div><p class="hint" id="intro"></p><datalist id="dnames">${[...new Set(quotes.flatMap(q => (q.discounts || []).map(d => d.name)).filter(n => n && n !== 'Ďalšia zľava' && n !== PROMO))].slice(0, 30).map(n => `<option value="${esc(n)}">`).join('')}</datalist>
  <h2>Výsledná cena</h2>
  <label>Dohodnutá cena s DPH v € (nepovinné)<input id="f-final" inputmode="decimal" autocomplete="off" value="${esc(form.final)}" placeholder="Nechaj prázdne a cena sa vypočíta zo zliav"></label><p class="bad" id="perr" role="alert"></p><div class="sum" id="sum"></div>
  <h2>Predajca</h2><label>Kto robí ponuku<select id="f-predajca">${window.claude.predajca(form.predajca).id ? '' : '<option value="">Vyber predajcu</option>'}${window.claude.predajcovia(form.predajca).map(p => `<option value="${esc(p.id)}"${p.id === window.claude.predajca(form.predajca).id ? ' selected' : ''}>${esc(p.meno)}</option>`).join('')}</select></label>
  <h2>Zákazník</h2><label>Meno alebo firma<input id="f-name" autocomplete="off" value="${esc(form.name)}"></label>
  <div class="g2" style="margin-top:12px"><label>Adresa<input id="f-addr" autocomplete="off" value="${esc(form.addr)}"></label><label>E-mail alebo telefón<input id="f-contact" autocomplete="off" value="${esc(form.contact)}"></label>
  <label>Dátum vystavenia<input type="date" id="f-date" value="${esc(form.date)}"></label><label>Ponuka platí do<input type="date" id="f-validTo" value="${esc(form.validTo)}"></label></div>
  <div id="photos"></div>
  <div class="bar"><button class="main" id="dl">Stiahnuť PDF ponuku</button><button type="button" id="fresh">Začať odznova</button></div><p class="hint" id="dlh"></p></form>
  <aside class="side" id="pv" aria-label="Náhľad ponuky" tabindex="0"><p>Pripravujem náhľad…</p></aside></div>`;
  const f = $('#qf');
  f.addEventListener('input', e => {
    const el = e.target, id = el.id;
    if (id === 'ofind') { find = el.value; return drawOpts(); }
    if (el.name === 'photo') form.photo = el.value;
    else if (el.dataset.d) { const [i, k] = el.dataset.d.split('.'), d = form.discounts[i]; d[k] = el.value; if (k !== 'name' && d.auto) { delete d.auto; } }
    else if (id === 'f-list') { const keep = form; find = ''; openG.clear(); form = { ...newForm(lists.find(x => x.id === el.value)), name: keep.name, addr: keep.addr, contact: keep.contact, date: keep.date, validTo: keep.validTo, predajca: keep.predajca }; viewQuote(); return $('#f-list').focus(); }
    else if (id === 'f-trim' || id === 'f-lv') { form.trim = Number(el.value); fit(); }
    else if (id === 'f-en') { const L = curList(), lv = L.trims[form.trim].lv, en = Number(el.value), k = L.trims.findIndex(t => t.en === en && t.lv === lv); form.trim = k < 0 ? L.trims.findIndex(t => t.en === en) : k; if (k < 0) notice(`Výbava ${L.levels[lv]} sa s týmto motorom nevyrába. Vybrala sa ${L.trims[form.trim].name}.`); fit(); viewQuote(); return $('#f-en').focus(); }
    else if (id === 'f-color') { form.color = el.value; pickPhoto(); drawAsk(); }
    else if (el.dataset.opt) { form.opts[el.dataset.opt] = el.checked; drawOpts(); $(`[data-opt="${el.dataset.opt}"]`)?.focus(); }
    else if (el.dataset.ask) form.ask[el.dataset.ask] = el.value;
    else if (el.dataset.x) { const [i, k] = el.dataset.x.split('.'); form.extras[i][k] = el.value; }
    else if (id === 'f-predajca') { form.predajca = el.value; window.claude.zapamatajPredajcu(el.value); el.querySelector('[value=""]')?.remove(); }
    else if (id?.startsWith('f-')) form[id.slice(2)] = el.value;
    refresh();
  });
  f.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'addx') { form.extras.push({ name: '', price: '' }); drawExtras(); $(`[data-x="${form.extras.length - 1}.name"]`).focus(); }
    if (b.dataset.rmx) { form.extras.splice(b.dataset.rmx, 1); drawExtras(); refresh(); }
    if (b.id === 'usenew') { const k = form; form = { ...newForm(lists.find(x => x.id === curList().replacedBy)), name: k.name, addr: k.addr, contact: k.contact, date: k.date, validTo: k.validTo, predajca: k.predajca }; viewQuote(); }
    if (b.id === 'fresh') { form = newForm(curList()); current = null; find = ''; openG.clear(); viewQuote(); }
    if (b.id === 'useintro') { form.discounts.unshift({ name: PROMO, type: 'eur', value: '', auto: 'intro' }); refresh(); drawDiscounts(); $('#discs input')?.focus(); }
    if (b.id === 'addd') { form.discounts.push({ name: '', type: 'eur', value: '' }); drawDiscounts(); $(`[data-d="${form.discounts.length - 1}.name"]`).focus(); }
    if (b.dataset.rmd) { form.discounts.splice(b.dataset.rmd, 1); drawDiscounts(); refresh(); $('#addd').focus(); }
    if (b.dataset.keep) { const i = Number(b.dataset.keep), cents = parseEur(form.ask['c' + i]); if (cents == null) return notice('Najprv zadaj platnú sumu.', true); const n = copy(curList()); if (n.kind === 'skoda') n.colors[i].p = n.colors[i].p.map(p => p ?? cents); else n.colors[i].price = cents; n.colors[i].why = 'Doplnené ručne.'; await store(n); notice('Príplatok je uložený v cenníku.'); viewQuote(); }
  });
  f.addEventListener('submit', async e => {
    e.preventDefault(); const b = $('#dl'), { q } = state(); if (!q || b.disabled) return;
    if ($('#f-predajca').options.length > 1 && !$('#f-predajca').value) { $('#f-predajca').focus(); return notice('Vyber, kto robí ponuku.', true); }
    b.disabled = true; b.textContent = 'Pripravujem PDF…';
    try {
      const saved = pack(form, curList()), nova = !current; if (nova) q.no = await window.claude.cislo(q.no);
      await storeQuote({ ...q, listId: form.listId, form: { ...saved, predajca: window.claude.predajca(form.predajca).id }, predajca: window.claude.predajca(form.predajca).id, savedAt: Date.now() }); current = q.no; const lost = await save(q);
      notice(lost ? `Ponuka ${q.no} je uložená, ale fotka auta sa nenačítala a v PDF chýba.` : `Ponuka ${q.no} je stiahnutá a uložená.`, lost);
    } catch (x) { console.error(x); notice(saveError(x), true); }
    if (b.isConnected) { b.disabled = false; b.textContent = 'Stiahnuť PDF ponuku'; refresh(); }
  });
  f.addEventListener('toggle', e => { if (e.target.dataset?.g && !find) openG[e.target.open ? 'add' : 'delete'](e.target.dataset.g); }, true);
  state(); drawColors(); drawPhotos(); drawAsk(); drawOpts(); drawExtras(); drawDiscounts(); refresh(true);
}
/** Po zmene motora alebo výbavy vyradí, čo sa už nedá objednať alebo je v cene. */
function fit() {
  const L = curList(), v = view(L, form.trim), gone = [], t = L.trims[form.trim];
  for (const i in form.opts) if (form.opts[i] && !v.options.some(o => String(o.i) === i)) { delete form.opts[i]; const o = L.options[i], p = o.p?.[t.lv], std = (Array.isArray(p) ? p[t.en] : p) === 's'; gone.push(`${optName(o)} ${std ? 'je už v cene' : 'sa nedá objednať'}`); }
  if (form.color && !v.colors.some(c => String(c.i) === form.color)) { gone.push(`farba ${L.colors[form.color].name} sa nedá objednať`); form.color = ''; pickPhoto(); }
  if (gone.length) notice(`Zmena výberu: ${gone.join(', ')}.`, true);
  state(); drawColors(); drawPhotos(); drawAsk(); drawOpts(); drawDiscounts();
}
const PROMO = 'Zvýhodnenie z cenníka';
/** Obrázok auta v zvolenej farbe; bez neho ostane hlavná fotka a appka na to upozorní. */
const colorPhoto = () => curList().colors[form.color]?.photo || '';
function pickPhoto() { form.photo = colorPhoto() || curList().photos?.[0] || ''; drawPhotos(); }
function drawPhotos() {
  const l = curList(), cp = colorPhoto(), c = l.colors[form.color], a = [...new Set([cp, ...(l.photos || [])].filter(Boolean))];
  $('#photos').innerHTML = a.length ? `<h2>Obrázok v ponuke</h2><div class="ph">${a.map((p, i) => `<label><input type="radio" name="photo" value="${esc(p)}"${form.photo === p ? ' checked' : ''}><img src="${esc(blobUrl(p))}" alt="${p === cp ? `Auto vo farbe ${esc(c.name)}` : `Fotka ${i + 1}`}"></label>`).join('')}</div><div id="phw"></div>` : '';
}
/** Upozornenie, keď obrázok neukazuje presne to, čo je v ponuke. */
function photoNote() {
  const l = curList(), c = l.colors[form.color], body = l.engines?.[l.trims[form.trim].en].body || '', out = [];
  if (form.photo && c && form.photo !== c.photo) out.push(c.photo ? `Vybraná fotka neukazuje auto vo farbe ${c.name}.` : `Obrázok modelu vo farbe ${c.name} nemám. Auto na fotke má inú farbu.`);
  if (c?.photo && form.photo === c.photo && l.photoBody && body && !body.endsWith(l.photoBody)) out.push(`Obrázok ukazuje ${l.photoBody === 'Enyaq' ? 'verziu SUV' : `verziu ${l.photoBody}`}, v ponuke je ${body}.`);
  return out.map(x => `<p class="note" style="margin-top:10px">${esc(x)}</p>`).join('');
}
function drawDiscounts() {
  $('#discs').innerHTML = form.discounts.map((d, i) => `<div class="disc"><label>Názov zľavy<input list="dnames" autocomplete="off" data-d="${i}.name" value="${esc(d.name)}" placeholder="napríklad Vianočná akcia"></label><label>Výška<input inputmode="decimal" autocomplete="off" data-d="${i}.value" value="${esc(d.value)}"></label><label>Typ<select data-d="${i}.type"><option value="eur"${d.type === 'eur' ? ' selected' : ''}>€</option><option value="pct"${d.type === 'pct' ? ' selected' : ''}>%</option></select></label><button type="button" class="x" data-rmd="${i}" aria-label="Odstrániť zľavu ${esc(d.name || i + 1)}">✕</button></div>`).join('');
}
function drawColors() {
  $('#f-color').innerHTML = `<option value="">Neuvedená</option>${view(curList(), form.trim).colors.map(c => `<option value="${c.i}"${String(c.i) === form.color ? ' selected' : ''}>${esc(c.name)}, ${c.price == null ? 'cena chýba v cenníku' : c.price ? '+ ' + esc(eur(c.price)) : 'bez príplatku'}</option>`).join('')}`;
}
function drawAsk() {
  const c = view(curList(), form.trim).colors.find(c => String(c.i) === form.color), box = $('#askc');
  box.innerHTML = c && c.price == null ? `<label style="margin-top:12px">Príplatok za ${esc(c.name)} s DPH<input class="miss" inputmode="decimal" data-ask="c${form.color}" value="${esc(form.ask['c' + form.color])}" placeholder="napríklad 990"></label><p class="hint">Cenník túto cenu neuvádza. Ak je bez príplatku, napíš 0.</p><button type="button" class="link" data-keep="${form.color}">Zapamätať v cenníku</button>` : '';
}
function drawOpts() {
  const all = view(curList(), form.trim).options, plain = t => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''), w = plain(find.trim()), G = new Map();
  for (const o of all) if (!w || plain([o.name, o.code, ...(o.items || [])].join(' ')).includes(w)) G.set(o.g || 'Príplatky', [...(G.get(o.g || 'Príplatky') || []), o]);
  const row = o => `<label class="pick"><input type="checkbox" data-opt="${o.i}"${form.opts[o.i] ? ' checked' : ''}><span>${esc(o.name)}${o.code ? ` <small>${esc(o.code)}</small>` : ''}${o.items?.length ? `<small class="in">${esc((o.under?.length ? `všetko z ${o.under[0].name}; ` : '') + o.items.join('; '))}</small>` : ''}${o.note ? `<small class="in"><b>Podmienky a poznámky:</b> ${esc(o.note)}</small>` : ''}</span><em>${o.price == null ? 'cena chýba' : o.price ? esc(eur(o.price)) : 'bez príplatku'}</em></label>${o.price == null && form.opts[o.i] ? `<label>Cena: ${esc(o.name)}<input class="miss" inputmode="decimal" data-ask="o${o.i}" value="${esc(form.ask['o' + o.i])}"></label>` : ''}`;
  $('#opts').innerHTML = [...G].map(([g, a]) => { const n = a.filter(o => form.opts[o.i]).length; return `<details data-g="${esc(g)}"${w || openG.has(g) || G.size === 1 ? ' open' : ''}><summary>${esc(g)} <small>${n ? `vybrané ${n} z ${a.length}` : a.length}</small></summary>${a.map(row).join('')}</details>`; }).join('') || `<p class="mut">${all.length ? 'Nič sa nenašlo.' : 'Cenník pre túto výbavu nemá príplatky.'}</p>`;
}
function drawExtras() { $('#extras').innerHTML = form.extras.map((x, i) => `<div class="row" style="margin-top:8px"><input aria-label="Názov príplatku" placeholder="Názov, napr. zimné kolesá" data-x="${i}.name" value="${esc(x.name)}"><input aria-label="Cena príplatku" inputmode="decimal" placeholder="Cena €" data-x="${i}.price" value="${esc(x.price)}"><button type="button" class="x" data-rmx="${i}" aria-label="Odstrániť príplatok">✕</button></div>`).join(''); }
let pvT, find = '';
const openG = new Set();
function refresh(now) {
  const { l, t, r, q, picked, promo } = state();
  if ($('#phw')) $('#phw').innerHTML = photoNote();
  $('#clash').innerHTML = clashes(picked).map(x => `<p class="note" style="margin-top:12px">${esc(x)}</p>`).join('');
  $('#perr').textContent = r.error || (r.missing ? `Doplň cenu: ${r.missing.join(', ')}.` : ''); $('#f-final').classList.toggle('err', /^Výsledná/.test(r.error || ''));
  const has = form.discounts.some(d => d.auto); $('#useintro').hidden = !promo || has; $('#useintro').textContent = `Pridať zvýhodnenie z cenníka ${promo ? eur(promo) : ''}`;
  $('#intro').textContent = promo ? `Akciová cena z cenníka je ${eur(t.intro)}${t.introNote ? `, ${t.introNote}` : ''}. Over, či sa dá spojiť s ďalšími zľavami.` : has ? 'Pre túto výbavu cenník zvýhodnenie neuvádza, táto zľava sa preto neráta.' : '';
  $('#sum').innerHTML = `<div><span>Cenníková cena s príplatkami</span><span>${r.total == null ? '–' : esc(eur(r.total))}</span></div>${(r.items || []).length > 1 ? r.items.map(d => `<div><span>${esc(d.name || 'Zľava')}${d.pct == null ? '' : ` (${esc(pct(d.pct))})`}</span><span>−${esc(eur(d.cents))}</span></div>`).join('') : ''}<div><span>${(r.items || []).length > 1 ? 'Zľavy spolu' : 'Zľava'}</span><span>${r.final == null ? '–' : `${esc(eur(r.discount))} (${esc(pct(r.pct))})`}</span></div><div class="big"><span>Výsledná cena s DPH</span>${r.final == null ? '–' : esc(eur(r.final))}</div><div><span>Bez DPH</span><span>${r.final == null ? '–' : esc(eur(r.net))}</span></div>`;
  $('#warns').innerHTML = (replaced(curList()) ? `<p class="note">Tento cenník už nahradil novší, platný od ${esc(skDate(l.replacedFrom))}. <button type="button" class="link" id="usenew">Použiť nový cenník</button></p>` : l.validFrom > form.date ? `<p class="note">Tento cenník začne platiť až ${esc(skDate(l.validFrom))}.</p>` : expired(l) ? `<p class="note">Tento cenník platil do ${esc(skDate(l.validTo))}. Over, či ceny ešte platia, alebo nahraj nový.</p>` : form.validTo && l.validTo && form.validTo > l.validTo ? `<p class="note">Ponuka platí do ${esc(skDate(form.validTo))}, ale cenník končí ${esc(skDate(l.validTo))}.</p>` : '') + (!dealer.name ? '<p class="note">V ponuke zatiaľ chýba predajca. <a href="#udaje">Doplniť názov a kontakt</a></p>' : '');
  $('#dl').disabled = !q; $('#dlh').textContent = current ? `Upravuješ ponuku ${current}. Ďalšie stiahnutie ju prepíše, pre novú klikni na Začať odznova.` : `Číslo ponuky bude ${nextNo()}, ak medzitým neuloží ponuku kolega. Stiahnutá ponuka sa uloží aj medzi uložené.`;
  try { sessionStorage.setItem('form-skoda', JSON.stringify({ form: pack(form, curList()), current })); } catch { }
  window.claude?.hot?.snapshot?.(() => ({ form: pack(form, curList()), current }));
  clearTimeout(pvT); const box = $('#pv');
  if (!q) { previewN++; box.innerHTML = '<p>Náhľad sa ukáže, keď bude cena úplná.</p>'; return; }
  pvT = setTimeout(() => box.isConnected && preview(q, box), now === true ? 0 : 400);
}

/* ---------- Ukladanie ---------- */
async function store(l) {
  const { id, ...data } = l;
  if (db) await db.doc('lists/' + id).set(data);
  const i = lists.findIndex(x => x.id === id); i < 0 ? lists.push(l) : lists[i] = l; lists.sort((x, y) => listName(x).localeCompare(listName(y), 'sk', { numeric: true }) || (y.validFrom || '').localeCompare(x.validFrom || ''));
}
async function storeQuote(q) {
  if (db) await db.doc('quotes/' + q.no).set(copy(q));
  const i = quotes.findIndex(x => x.no === q.no); q = { ...q, autor: quotes[i]?.autor ?? window.claude.meno, moja: quotes[i]?.moja ?? true }; i < 0 ? quotes.unshift(q) : quotes[i] = q;
}

/* ---------- Cenníky ---------- */
const AKT = {
  lists: () => lists, busy: () => busy, openPdf, pdfText, notice, krok: (v, t) => step(v, t),
  zacni: text => { busy = { ctl: new AbortController(), v: 2, text }; notice(''); $('#akt').disabled = true; progress(); return busy.ctl.signal; },
  hotovo: () => { busy = null; AKT.zobraz(); }, zobraz: () => { if (location.hash === '#cenniky' && !draft) viewLists(); },
  obnov: async () => { lists = (await db.collection('lists').get()).docs.map(d => ({ ...copy(d.data()), id: d.id })).sort((x, y) => listName(x).localeCompare(listName(y), 'sk', { numeric: true }) || (y.validFrom || '').localeCompare(x.validFrom || '')); }, skontroluj: d => { draft = d; viewReview(); scrollTo(0, 0); }, skoda: { geometry, parseList, parseTech, build }
};
function viewLists() {
  if (draft) return viewReview();
  main.innerHTML = `<h1>Cenníky</h1>${aktPanel()}<p class="lenspravca">Nový cenník nahraj aj s PDF technických údajov, oba súbory vyber naraz. Pred uložením všetko skontroluješ. Starší cenník toho istého modelu ostane medzi neplatnými, kým ho nevymažeš.</p>
  <div class="bar"><label class="btn">Nahrať cenník a technické údaje<input type="file" multiple id="up" accept="application/pdf,.pdf"></label></div><div id="prog" aria-live="polite"></div>
  ${checkLine()}${[['', l => !expired(l)], ['Neplatné cenníky', expired]].map(([g, ok]) => { const a = lists.filter(ok); return a.length ? (g ? `<h2>${g}</h2><p class="hint">Ostávajú tu, kým ich ručne nevymažeš.</p>` : '') + a.map(l => `<div class="item"><div><strong>${esc(listName(l))}</strong><br><small>${esc((l.levels || l.trims.map(t => t.name)).join(', '))}${l.engines ? ` · motorizácie: ${l.engines.length}` : ''}${l.validFrom ? ` · platí od ${esc(skDate(l.validFrom))}` : ''}${replaced(l) ? ` · neplatný, nahradil ho cenník od ${esc(skDate(l.replacedFrom))}` : l.validTo ? ` · ${expired(l) ? 'platnosť skončila' : 'platí do'} ${esc(skDate(l.validTo))}` : ''}</small></div><button data-edit="${esc(l.id)}">Upraviť</button><button class="x" data-del="${esc(l.id)}">Vymazať</button></div>`).join('') : ''; }).join('') || '<p class="mut">Zatiaľ tu nie je žiadny cenník.</p>'}`;
  bindCheckLine(); aktNapoj(AKT); if (busy) progress();
  $('#up').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) uploadS(f); };
  main.querySelectorAll('[data-edit]').forEach(b => b.onclick = async () => { const l = copy(lists.find(x => x.id === b.dataset.edit)); draft = { list: l, text: '', doc: null, photos: (l.photos || []).map(p => ({ src: p, on: true })), edit: true }; viewReview(); if (l.pdf) try { draft.doc = await openPdf(new Uint8Array(await (await fetch(blobUrl(l.pdf))).arrayBuffer())); draft.text = await pdfText(draft.doc); if (draft?.list === l) viewReview(); } catch (e) { console.warn('zdrojové PDF', e); } });
  main.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Naozaj vymazať?'; return; }
    try { if (db) await db.doc('lists/' + b.dataset.del).delete(); lists = lists.filter(l => l.id !== b.dataset.del); for (const o of lists.filter(l => l.replacedBy === b.dataset.del)) { const n = copy(o); delete n.replacedBy; delete n.replacedFrom; await store(n); } viewLists(); } catch { notice('Cenník sa nepodarilo vymazať. Skús to znova.', true); }
  });
}
function progress() {
  const p = $('#prog'); if (!p) return; if (!busy) return p.innerHTML = '';
  p.innerHTML = `<p>${esc(busy.text)}</p><progress max="100" value="${busy.v}"></progress><div class="bar"><button id="stop">Zastaviť</button></div>`; $('#stop').onclick = () => busy?.ctl.abort();
}
const step = (v, text) => { if (busy) { Object.assign(busy, { v, text }); progress(); } };
const READ_ERR = { cancelled: 'Čítanie je zastavené.', scan: 'V tomto PDF nie je text a obrázky sa tu nedajú prečítať. Skús cenník stiahnutý priamo od importéra.', no_trims: 'V PDF som nenašiel žiadnu výbavu s cenou. Je to cenník jedného modelu?', not_granted: 'Na čítanie cenníka treba appke povoliť používanie Claude. Obnov stránku a povoľ to.', sampling_disabled: 'Toto PDF nemá rozloženie cenníka Škoda, appka ho nevie prečítať.', rate_limited: 'Claude má teraz vyčerpaný limit. Skús to neskôr.', invalid_json: 'Cenník sa nepodarilo prečítať celý. Skús to ešte raz. Ak je v ňom viac modelov, nahraj každý zvlášť.', PasswordException: 'PDF je chránené heslom.', InvalidPDFException: 'Tento súbor nie je platné PDF.' };
/** Cenník Škoda číta presne podľa rozloženia tabuliek, bez Claude. Iné PDF pošle na pôvodné čítanie cez Claude. */
async function uploadS(files) {
  if (busy) return; if (files.length > 2) return notice('Vyber najviac dva súbory: cenník a technické údaje toho istého modelu.', true); if (files.some(f => f.size > 30e6)) return notice('PDF je väčšie ako 30 MB.', true);
  busy = { ctl: new AbortController(), v: 3, text: 'Otváram PDF…' }; progress(); notice(''); let raw, tech, src;
  try {
    for (const [k, file] of files.entries()) {
      const bytes = new Uint8Array(await file.arrayBuffer()), doc = await openPdf(bytes.slice()), geo = [];
      for (let i = 1; i <= doc.numPages; i++) { geo.push(await geometry(doc, i)); step(5 + 60 * (k + i / doc.numPages) / files.length, `Čítam ${file.name}, strana ${i} z ${doc.numPages}…`); if (busy.ctl.signal.aborted) throw { code: 'cancelled' }; }
      const attempt = f => { try { return f(geo); } catch (e) { console.warn(e); return null; } }, a = attempt(parseList);
      if (a?.engines.length && a.levels.length) { if (raw) throw { code: 'two' }; raw = a; src = { doc, bytes }; } else { const t = attempt(parseTech); if (t?.cols.length) tech = t; }
    }
    if (!raw) { busy = null; progress(); if (files.length === 1 && !tech) return upload(files[0]); return notice(tech ? 'Toto sú len technické údaje. Pridaj k nim aj cenník.' : 'V týchto PDF som cenník Škoda nerozpoznal. Skús nahrať len samotný cenník.', true); }
    const { list, warn } = build(raw, tech), old = lists.filter(l => l.model === list.model).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0];
    if (!tech) {
      const from = i => old?.engines?.findIndex(e => e.name === list.engines[i].name) ?? -1, map = list.engines.map((_, i) => from(i)); warn.splice(0, warn.length, ...warn.filter(w => !/^Bez technických/.test(w)));
      if (map.some(i => i >= 0)) { list.specs = old.specs.map(r => ({ ...r, v: map.map(i => i < 0 ? '' : r.v[i]) })); map.forEach((i, k) => { if (i >= 0) list.engines[k].facts = old.engines[i].facts; }); }
      warn.push(map.every(i => i >= 0) ? 'Technické údaje nie sú priložené, ostali z doterajšieho cenníka.' : 'Technické údaje nie sú priložené a niektorej motorizácii chýbajú.');
    }
    if (old) { list.photoBody = old.photoBody || ''; for (const c of list.colors) { const o = old.colors.find(o => o.name === c.name); if (o?.photo) c.photo = o.photo; } }
    const base = (old?.id || list.model.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-')).replace(/-\d{4}-\d\d-\d\d$/, '');
    if (old && old.validFrom === list.validFrom) { list.id = old.id; for (const k of ['replaces', 'replacedBy', 'replacedFrom']) if (old[k]) list[k] = old[k]; }
    else { list.id = old ? `${base}-${list.validFrom || today()}` : base; if (old && old.validFrom < list.validFrom) list.replaces = old.id; }
 step(75, 'Hľadám fotky auta…');
    const { doc, bytes } = src, text = await pdfText(doc), photos = old?.photos?.length ? old.photos.map(p => ({ src: p, on: true })) : (await pdfPhotos(doc).catch(() => [])).map(b => ({ blob: b, src: URL.createObjectURL(b), on: true }));
    draft = { list, text, doc, warn, old, file: new Blob([bytes], { type: 'application/pdf' }), photos }; busy = null;
    location.hash === '#cenniky' ? viewLists() : notice('Cenník je prečítaný. Skontroluj ho v časti Cenníky.');
  } catch (e) { console.error(e); busy = null; progress(); notice(e?.code === 'two' ? 'Vyber cenník len jedného modelu.' : READ_ERR[e?.code] || READ_ERR[e?.name] || 'Čítanie sa nepodarilo. Skús to znova.', e?.code !== 'cancelled'); }
}
async function upload(file) {
  if (busy) return; if (file.size > 30e6) return notice('PDF je väčšie ako 30 MB.', true);
  busy = { ctl: new AbortController(), v: 3, text: 'Otváram PDF…' }; progress(); notice('');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer()), doc = await openPdf(bytes.slice());
    step(10, 'Čítam text…'); const text = await pdfText(doc);
    step(16, 'Hľadám fotky auta…'); const photos = await pdfPhotos(doc).catch(e => (console.warn(e), []));
    sample ??= await use('sample'); if (!sample) throw { code: 'sampling_disabled' };
    const list = await extract({ sample, doc, text, signal: busy.ctl.signal, onStep: (s, n = 0) => s === 'base' ? step(25, 'Claude hľadá výbavy, ceny, farby a záruku…') : step(Math.min(95, 55 + n / 2), `Claude prepisuje výbavu a parametre…${n ? ` ${n} riadkov` : ''}`) });
    list.id = 'c' + Date.now().toString(36);
    draft = { list, text, doc, file: new Blob([bytes], { type: 'application/pdf' }), photos: photos.map(b => ({ blob: b, src: URL.createObjectURL(b), on: true })) };
    busy = null; location.hash === '#cenniky' ? viewLists() : notice('Cenník je prečítaný. Skontroluj ho v časti Cenníky.');
  } catch (e) { console.error(e); busy = null; progress(); notice(READ_ERR[e?.code] || READ_ERR[e?.name] || 'Čítanie sa nepodarilo. Skús to znova.', e?.code !== 'cancelled'); }
}

const at = (o, p) => p.split('.').reduce((x, k) => x?.[k], o);
function put(o, p, v) { const k = p.split('.'), last = k.pop(); at(o, k.join('.') || '')[last] = v; }
function viewReview() {
  const { list: l, doc, edit } = draft, V = verifier(draft.text), n = l.trims.length; let bad = 0;
  const inp = (p, label, o = {}) => {
    const v = at({ l }, 'l.' + p), money = o.money; let cls = '', tip = '';
    if (money && v == null) cls = 'miss'; else if (V && (money ? !V.price(v) : o.num && !V.value(v))) { cls = 'err'; bad++; tip = ' title="Toto číslo som v texte cenníka nenašiel"'; }
    return `<input data-p="${p}"${money ? ' data-m inputmode="decimal"' : ''} type="${o.type || 'text'}" class="${cls}"${tip} aria-label="${esc(label)}" placeholder="${esc(o.ph || '')}" value="${esc(money ? eurInput(v) : v)}">`;
  };
  const lab = (t, p, o) => `<label>${t}${inp(p, t, o)}</label>`, rm = (k, i) => `<button type="button" class="x" data-rm="${k}.${i}" aria-label="Odstrániť riadok">✕</button>`;
  const names = l.trims.map(t => `<span>${esc(t.name)}</span>`).join('');
  const table = (key, unit) => { let g; return `<div class="row ${unit ? 'sp' : 'tr'} head" style="--n:${n}"><span>Položka</span>${unit ? '<span>Jednotka</span>' : ''}${names}</div>` + l[key].map((r, i) => `${r.g !== g ? `<h2>${esc(g = r.g)}</h2>` : ''}<div class="row ${unit ? 'sp' : 'tr'}" style="--n:${n}">${inp(`${key}.${i}.l`, 'Položka')}${unit ? inp(`${key}.${i}.u`, 'Jednotka') : ''}${r.v.map((_, k) => inp(`${key}.${i}.v.${k}`, `${r.l}, ${l.trims[k].name}`, { num: 1 })).join('')}${rm(key, i)}</div>`).join('') + `<button type="button" class="link" data-add="${key}">Pridať riadok</button>`; };
  const cell = (p, label) => { const v = at({ l }, 'l.' + p), nums = [v].flat().filter(x => typeof x === 'number'), off = V && !nums.every(V.price); if (off) bad++; return `<input data-c data-p="${p}" class="${off ? 'err' : [v].flat().includes(null) ? 'miss' : ''}" aria-label="${esc(label)}" value="${esc(cellText(v, eurInput))}">`; };
  const S = l.kind === 'skoda', m = S ? l.levels.length : 0, heads = S ? `<div class="row tr head" style="--n:${m}"><span>Položka</span>${l.levels.map(x => `<span>${esc(x)}</span>`).join('')}</div>` : '';
  const only = r => [r.en && r.en.length < l.engines.length ? `Len pre: ${r.en.map(i => l.engines[i].name).join('; ')}` : '', r.items?.join('; '), r.note].filter(Boolean).map(x => `<p class="hint" style="margin:-4px 0 10px">${esc(x)}</p>`).join('');
  const matrix = (key, get) => { let g; return heads + l[key].map((r, i) => `${r.g && r.g !== g ? `<h2>${esc(g = r.g)}</h2>` : ''}<div class="row tr" style="--n:${m}">${inp(`${key}.${i}.${get.name}`, 'Položka')}${l.levels.map((x, k) => get.cell(i, k, `${r[get.name]}, ${x}`)).join('')}${rm(key, i)}</div>${r.code ? `<p class="hint" style="margin:-4px 0 4px">Kód ${esc(r.code)}</p>` : ''}${only(r)}`).join(''); };
  const en = draft.en ??= 0;
  const photosHtml = () => `<h2>Fotky do ponuky</h2><div class="ph">${draft.photos.map((p, i) => `<div><img src="${esc(blobUrl(p.src))}" alt="Fotka ${i + 1}"><label class="seg" style="gap:6px;align-items:center"><input style="position:static;opacity:1" type="checkbox" data-ph="${i}"${p.on ? ' checked' : ''}>${i === draft.photos.findIndex(x => x.on) ? 'Hlavná' : 'Použiť'}</label></div>`).join('')}</div><div class="bar"><label class="btn">Pridať vlastnú fotku<input type="file" id="addph" accept="image/jpeg,image/png,image/webp"></label></div>`;
  const body = S ? `${l.url ? `<p><a href="${esc(l.url)}" target="_blank" rel="noopener">Otvoriť cenník na webe Škoda</a></p>` : ''}${draft.warn?.length ? `<div class="note"><b>Skontroluj:</b><br>${draft.warn.map(esc).join('<br>')}</div>` : ''}${draft.old ? `<p>${l.replaces ? `Cenník ${esc(l.model)} platný od ${esc(skDate(draft.old.validFrom))} sa presunie medzi neplatné od ${esc(skDate(l.validFrom))}. Nevymaže sa.` : l.id === draft.old.id ? `Cenník s rovnakým dátumom už v appke je. Uložením ho prepíšeš.` : `V appke je novší cenník, platný od ${esc(skDate(draft.old.validFrom))}. Tento sa uloží popri ňom.`}</p>` : ''}<h2>Model</h2><div class="g3">${lab('Model', 'model')}${lab('Platí od', 'validFrom', { type: 'date' })}${lab('Platí do', 'validTo', { type: 'date' })}</div>
  <h2>Ceny s DPH</h2>${l.engines.map((e, i) => `<div class="trim"><p><b>${esc(e.name)}</b></p>${l.trims.map((t, k) => t.en === i ? `<div class="g3" style="margin-bottom:8px"><span style="align-self:center">${esc(t.name)}</span>${lab('Základná cena €', `trims.${k}.price`, { money: 1 })}${lab('Akciová cena €', `trims.${k}.intro`, { money: 1 })}</div>` : '').join('')}</div>`).join('')}
  <h2>Farby</h2><p class="hint">– sa nedá objednať, ● je v cene, 0 je bez príplatku. Prázdne políčko znamená, že si cenu appka pri ponuke vypýta. Dve sumy s lomkou platia pre rôzne motorizácie.</p>${matrix('colors', { name: 'name', cell: (i, k, t) => cell(`colors.${i}.p.${k}`, t) })}
  <details open><summary>Príplatky (${l.options.length} položiek)</summary>${matrix('options', { name: 'name', cell: (i, k, t) => cell(`options.${i}.p.${k}`, t) })}</details>
  <h2>Záruka</h2>${l.warranty.map((w, i) => `<div class="row" style="grid-template-columns:minmax(0,1fr) 44px"><textarea rows="3" data-p="warranty.${i}" aria-label="Znenie záruky">${esc(w)}</textarea>${rm('warranty', i)}</div>`).join('')}<button type="button" class="link" data-add="warranty">Pridať znenie záruky</button>${photosHtml()}
  <details><summary>Základná výbava (${l.equipment.length} položiek)</summary><p class="hint">● je v cene, – nie je.</p>${matrix('equipment', { name: 'l', cell: (i, k, t) => inp(`equipment.${i}.v.${k}`, t) })}<button type="button" class="link" data-add="equipment">Pridať riadok</button></details>
  <details${draft.specOpen ? ' open' : ''}><summary>Technické parametre (${l.specs.length} položiek)</summary><label>Motorizácia<select id="ren">${l.engines.map((e, i) => `<option value="${i}"${i === en ? ' selected' : ''}>${esc(e.name)}</option>`).join('')}</select></label><div style="margin-top:12px">${l.specs.map((r, i) => `<div class="row" style="grid-template-columns:repeat(2,minmax(0,1fr)) 44px">${inp(`specs.${i}.l`, 'Parameter')}${inp(`specs.${i}.v.${en}`, r.l)}${rm('specs', i)}</div>`).join('')}</div></details>` : `<h2>Model</h2><div class="g2">${lab('Značka', 'brand')}${lab('Model', 'model')}${lab('Platí od', 'validFrom', { type: 'date' })}${lab('Platí do', 'validTo', { type: 'date' })}</div>
  <h2>Výbavy a ceny s DPH</h2>${l.trims.map((t, i) => { const off = t.price != null && t.priceNet != null && Math.abs(t.priceNet * (100 + l.vat) / 100 - t.price) > 150; return `<div class="trim"><div class="g3">${lab('Názov', `trims.${i}.name`)}${lab('Cenníková cena €', `trims.${i}.price`, { money: 1 })}${lab('Uvádzacia cena €', `trims.${i}.intro`, { money: 1 })}</div>${off ? `<p class="bad">Cena bez DPH v cenníku (${esc(eur(t.priceNet))}) k tejto cene nesedí.</p>` : ''}<details><summary>Prehľad na titulnej strane</summary>${t.facts.map((_, k) => `<div class="g2" style="margin-bottom:8px">${inp(`trims.${i}.facts.${k}.v`, 'Hodnota', { num: 1 })}${inp(`trims.${i}.facts.${k}.l`, 'Popis')}</div>`).join('')}</details></div>`; }).join('')}
  <h2>Farby</h2><p class="hint">Prázdna cena znamená, že si ju appka pri ponuke vypýta. Bez príplatku je 0.</p>${l.colors.map((c, i) => `<div class="row">${inp(`colors.${i}.name`, 'Farba')}${inp(`colors.${i}.price`, `Príplatok ${c.name}`, { money: 1, ph: 'vypýtať' })}${rm('colors', i)}</div>${c.why ? `<p class="hint" style="margin:-4px 0 10px">${esc(c.why)}</p>` : ''}`).join('')}<button type="button" class="link" data-add="colors">Pridať farbu</button>
  <h2>Príplatková výbava</h2>${l.options.map((o, i) => `<div class="row">${inp(`options.${i}.name`, 'Príplatok')}${inp(`options.${i}.price`, `Cena ${o.name}`, { money: 1, ph: 'vypýtať' })}${rm('options', i)}</div>${o.trims?.length ? `<p class="hint" style="margin:-4px 0 10px">Len pre ${esc(o.trims.join(', '))}</p>` : ''}`).join('')}<button type="button" class="link" data-add="options">Pridať príplatok</button>
  <h2>Záruka</h2>${l.warranty.map((w, i) => `<div class="row" style="grid-template-columns:minmax(0,1fr) 44px"><textarea rows="3" data-p="warranty.${i}" aria-label="Znenie záruky">${esc(w)}</textarea>${rm('warranty', i)}</div>`).join('')}<button type="button" class="link" data-add="warranty">Pridať znenie záruky</button>
  <h2>Fotky do ponuky</h2><div class="ph">${draft.photos.map((p, i) => `<div><img src="${esc(blobUrl(p.src))}" alt="Fotka ${i + 1}"><label class="seg" style="gap:6px;align-items:center"><input style="position:static;opacity:1" type="checkbox" data-ph="${i}"${p.on ? ' checked' : ''}>${i === draft.photos.findIndex(x => x.on) ? 'Hlavná' : 'Použiť'}</label></div>`).join('')}</div><div class="bar"><label class="btn">Pridať vlastnú fotku<input type="file" id="addph" accept="image/jpeg,image/png,image/webp"></label></div>
  <details open><summary>Výbava (${l.equipment.length} položiek)</summary><p class="hint">● je v cene, – nie je, o je za príplatok. Do ponuky ide len to, čo je v cene.</p>${table('equipment')}</details>
  <details open><summary>Technické parametre (${l.specs.length} položiek)</summary>${table('specs', 1)}</details>`;
  const missing = l.trims.filter(t => t.price == null).length;
  main.innerHTML = `<h1>${edit ? 'Upraviť' : 'Skontrolovať'} cenník ${esc(listName(l))}</h1>${V ? bad ? `<p class="note">${bad === 1 ? 'Jedno pole má číslo' : `Polia s číslom: ${bad}. Majú číslo`}, ktoré som v texte cenníka nenašiel. ${bad === 1 ? 'Je označené' : 'Sú označené'} červeným okrajom.</p>` : `<p>Všetky čísla som našiel aj v texte PDF. Skontroluj ešte, či sú pri správnej výbave.</p>` : edit ? '' : '<p class="note">Toto PDF je sken, čísla sa nedali automaticky overiť. Porovnaj ich s cenníkom.</p>'}${missing ? '<p class="note">Niektorej výbave chýba cenníková cena. Bez nej sa ponuka nedá spraviť.</p>' : ''}${l.warranty.length ? '' : '<p class="note">Záruku som v cenníku nenašiel. Ak v ňom je, doplň ju nižšie.</p>'}
  ${aktUpozornenia(draft)}<div class="${doc ? 'two' : ''} review"><form id="rf" novalidate>${body}<div class="bar"><button class="main" id="ok">${edit ? 'Uložiť zmeny' : 'Údaje sedia, uložiť'}</button><button type="button" id="no">Zahodiť</button></div></form>${doc ? '<aside class="side" id="src" tabindex="0" aria-label="Pôvodný cenník"></aside>' : ''}</div>`;
  if (doc) { draft.pages ??= (async () => { const a = []; for (let i = 1; i <= doc.numPages; i++) a.push(await pageCanvas(doc, i, 1100)); return a; })(); const mine = draft; mine.pages.then(a => draft === mine && $('#src')?.replaceChildren(...a)); }
  const f = $('#rf'), again = () => { const y = scrollY; viewReview(); scrollTo(0, y); };
  f.addEventListener('input', e => {
    const el = e.target; if (el.id === 'ren') { draft.en = Number(el.value); draft.specOpen = true; return again(); } if (el.dataset.ph) { draft.photos[el.dataset.ph].on = el.checked; return again(); }
    if (!el.dataset.p) return;
    if ('c' in el.dataset) { const v = cellValue(el.value, at({ l }, 'l.' + el.dataset.p), parseEur); el.classList.toggle('err', v === undefined); el.classList.toggle('miss', v === null); el.dataset.bad = v === undefined ? 1 : ''; if (v !== undefined) put(l, el.dataset.p, v); }
    else if ('m' in el.dataset) { const c = el.value.trim() ? parseEur(el.value) : null; el.classList.toggle('err', !!el.value.trim() && c == null); el.classList.toggle('miss', !el.value.trim()); el.dataset.bad = el.value.trim() && c == null ? 1 : ''; if (!el.dataset.bad) put(l, el.dataset.p, c); }
    else { el.classList.remove('err'); put(l, el.dataset.p, el.value); }
  });
  f.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.rm) { const [k, i] = b.dataset.rm.split('.'); l[k].splice(i, 1); again(); }
    if (b.dataset.add) { const k = b.dataset.add, g = l[k].at?.(-1)?.g || 'Ostatné'; l[k].push({ colors: { name: '', kind: '', price: null, why: '' }, options: { name: '', price: null, trims: [] }, warranty: '', equipment: { g, l: '', v: (l.levels || l.trims).map(() => '●') }, specs: { g, l: '', u: '', v: l.trims.map(() => '') } }[k]); again(); }
    if (b.id === 'no') { draft = null; viewLists(); scrollTo(0, 0); }
  });
  $('#addph').onchange = async e => { try { const src = await toData(await readUrl(e.target.files[0]), 1600); const bin = atob(src.split(',')[1]), blob = new Blob([Uint8Array.from(bin, c => c.charCodeAt(0))], { type: 'image/jpeg' }); draft.photos.unshift({ blob, src: URL.createObjectURL(blob), on: true }); again(); } catch { notice('Fotku sa nepodarilo načítať. Skús JPG alebo PNG.', true); } };
  f.addEventListener('submit', async e => {
    e.preventDefault(); const wrong = f.querySelector('[data-bad="1"]'); if (wrong) { wrong.focus(); return notice('Označená suma nie je platné číslo.', true); }
    if (!l.model.trim() || l.trims.some(t => !t.name.trim())) return notice('Doplň názov modelu a výbavy.', true);
    const b = $('#ok'); b.disabled = true; b.textContent = 'Ukladám…'; let lost = false;
    try {
      const ids = [];
      for (const p of draft.photos.filter(p => p.on)) { if (!p.blob) ids.push(p.src); else if (assets) try { p.id ??= (await assets.upload(p.blob)).id; ids.push(p.id); } catch (x) { console.warn(x); lost = true; } else lost = true; }
      if (draft.file && assets && !l.pdf) try { l.pdf = (await assets.upload(draft.file)).id; } catch (x) { console.warn(x); }
      l.photos = ids; for (const k of ['colors', 'options']) l[k] = l[k].filter(x => x.name.trim()); for (const k of ['equipment', 'specs']) l[k] = l[k].filter(x => x.l.trim()); l.warranty = l.warranty.filter(w => w.trim());
      if (draft.auto) Object.assign(l, await draft.auto(copy(l))); else await store(copy(l)); const prev = !edit && !draft.auto && l.replaces && lists.find(x => x.id === l.replaces); if (prev) await store({ ...copy(prev), replacedBy: l.id, replacedFrom: l.validFrom }); draft = null; form = { ...newForm(l), ...(form ? { name: form.name, addr: form.addr, contact: form.contact } : {}) }; current = null;
      notice(lost ? 'Cenník je uložený, ale fotky sa uložiť nepodarilo.' : 'Cenník je uložený.', lost); location.hash = '#ponuka'; scrollTo(0, 0);
    } catch (x) { console.error(x); notice('Cenník sa nepodarilo uložiť. Skús to znova.', true); b.disabled = false; b.textContent = 'Skúsiť uložiť znova'; }
  });
}

/* ---------- Uložené ponuky a predajca ---------- */
const mozem = q => q.moja || window.claude.rola === 'spravca';
async function obnovPonuky() {
  try {
    const stav = a => JSON.stringify(a.map(q => [q.no, q.savedAt])), pred = stav(quotes), n = (await db.collection('quotes').get()).docs.map(d => copy(d.data())).sort((x, y) => y.savedAt - x.savedAt);
    if (stav(n) !== pred) { quotes = n; if (location.hash === '#ulozene' && !$('#find')?.value) viewSaved(); }
  } catch (e) { console.warn(e); notice('Ponuky kolegov sa nepodarilo obnoviť, zoznam nemusí byť aktuálny.', true); }
}
function viewSaved() {
  main.innerHTML = `<h1>Uložené ponuky</h1>${quotes.length > 5 ? '<label style="max-width:420px">Hľadať<input id="find" type="search" placeholder="Meno, číslo alebo auto"></label>' : ''}<div id="ql"></div>`;
  const draw = (t = '') => {
    const s = t.toLowerCase(), a = quotes.filter(q => [q.no, q.title, q.customer?.name, q.autor, q.dealer?.person].join(' ').toLowerCase().includes(s));
    $('#ql').innerHTML = a.map(q => `<div class="item"><div><strong>${esc(q.customer?.name || 'Bez mena')}</strong><br><small>${esc(q.no)} · ${esc(q.title)} · ${esc(skDate(q.date))}${q.dealer?.person ? ` · ${esc(q.dealer.person)}` : ''}${q.autor && q.autor !== q.dealer?.person ? ` · vytvoril účet ${esc(q.autor)}` : ''}</small></div><b>${esc(eur(q.final))}</b><button data-dl="${esc(q.no)}">Stiahnuť</button><button data-open="${esc(q.no)}">${mozem(q) ? 'Upraviť' : 'Použiť ako vzor'}</button>${mozem(q) ? `<button class="x" data-del="${esc(q.no)}">Vymazať</button>` : ''}</div>`).join('') || `<p class="mut">${quotes.length ? 'Nič sa nenašlo.' : 'Zatiaľ nič. Ponuka sa sem uloží, keď ju stiahneš.'}</p>`;
  };
  draw(); if ($('#find')) $('#find').oninput = e => draw(e.target.value);
  $('#ql').onclick = async e => {
    const b = e.target.closest('button'); if (!b) return; const q = quotes.find(q => q.no === (b.dataset.dl || b.dataset.open || b.dataset.del));
    if (b.dataset.dl) { b.disabled = true; try { if (await save(copy(q))) notice('PDF je stiahnuté, ale fotka auta sa nenačítala.', true); } catch (x) { notice(saveError(x).replace(', ponuka sa neuložila', ''), true); } b.disabled = false; }
    if (b.dataset.open) { if (!lists.some(l => l.id === q.listId)) return notice('Cenník k tejto ponuke už nie je uložený. PDF sa dá stále stiahnuť.', true); const { f, lost } = unpack(q.form, lists.find(l => l.id === q.listId)); form = f; current = mozem(q) ? q.no : null; form.predajca = current ? q.predajca || window.claude.najdiPredajcu(q.dealer?.person) : ''; if (!current) { form.date = today(); form.validTo = today(dealer.days || 14); notice('Ponuka kolegu ostane bez zmeny. Táto sa uloží ako nová s vlastným číslom.'); } if (lost.length) notice(`Cenník sa medzitým zmenil. V novom už nie je: ${lost.join(', ')}.`, true); location.hash = '#ponuka'; }
    if (b.dataset.del) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Naozaj vymazať?'; return; } try { if (db) await db.doc('quotes/' + q.no).delete(); quotes = quotes.filter(x => x !== q); if (current === q.no) current = null; viewSaved(); } catch { notice('Ponuku sa nepodarilo vymazať.', true); } }
  };
}
function viewDealer() {
  const s = { days: 14, ...dealer };
  main.innerHTML = `<h1>Predajcovia</h1><div id="ludia"></div><section id="firma"><h2>Firma</h2><p>Tieto údaje sú spoločné a objavia sa v každej ponuke.</p><form id="df" style="max-width:640px"><label>Názov firmy<input id="d-name" value="${esc(s.name)}"></label><div class="g2" style="margin:12px 0"><label>Platnosť ponuky v dňoch<input id="d-days" type="number" min="1" max="365" value="${esc(s.days)}"></label></div>
  <p style="margin-bottom:4px"><b>Logo</b></p><div id="lg"></div><div class="bar"><label class="btn">Vybrať logo<input type="file" id="logo" accept="image/png,image/jpeg,image/webp,image/svg+xml"></label><button type="button" class="x" id="nologo">Bez loga</button></div><div class="bar"><button class="main">Uložiť údaje firmy</button></div></form></section>`;
  window.claude.strankaPredajcov($('#ludia'), notice);
  let logo = s.logo || ''; const draw = () => $('#lg').innerHTML = logo ? `<img src="${esc(logo)}" alt="Logo" style="max-width:240px;max-height:80px;background:#fff;padding:8px">` : '<p class="hint">Bez loga bude hore názov firmy.</p>'; draw();
  $('#logo').onchange = async e => { try { logo = await toData(await readUrl(e.target.files[0]), 600, 0, 'image/png'); if (logo.length > 60000) logo = await toData(logo, 600); draw(); } catch { notice('Logo sa nepodarilo načítať. Skús PNG alebo JPG.', true); } };
  $('#nologo').onclick = () => { logo = ''; draw(); };
  $('#df').onsubmit = async e => { e.preventDefault(); const next = { name: $('#d-name').value.trim(), days: Math.min(365, Math.max(1, parseInt($('#d-days').value) || 14)), logo };
    try { if (db) await db.doc('settings/main').set(next); if (form && next.days !== (dealer.days || 14)) form.validTo = today(next.days); dealer = next; notice('Údaje firmy sú uložené.'); } catch { notice('Údaje sa nepodarilo uložiť. Skús to znova.', true); } };
}

/* ---------- Štart ---------- */
function route() {
  if (!lists) return; const v = { '#cenniky': viewLists, '#ulozene': viewSaved, '#udaje': viewDealer }[location.hash] || viewQuote;
  document.querySelectorAll('nav a').forEach(a => a.getAttribute('href') === (v === viewQuote ? '#ponuka' : location.hash) ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  previewN++; v();
}
addEventListener('hashchange', () => { route(); scrollTo(0, 0); if (lists && db && location.hash === '#ulozene') obnovPonuky(); });
async function start(kept) {
  if (!kept?.form) try { kept = JSON.parse(sessionStorage.getItem('form-skoda')); } catch { }
  const slow = setTimeout(() => { if (!lists) main.innerHTML = '<p class="load">Údaje sa ešte nenačítali. Skúšam ďalej, skontroluj pripojenie.</p>'; }, 10000);
  use('sample').then(x => sample = x); use('assets').then(x => assets = x); use('downloads').then(x => downloads = x);
  db = await use('db');
  if (db) try {
    const [a, b, c] = await Promise.all([db.collection('lists').get(), db.collection('quotes').get(), db.doc('settings/main').get()]);
    quotes = b.docs.map(d => copy(d.data())).sort((x, y) => y.savedAt - x.savedAt); if (c.exists) dealer = copy(c.data());
    lists = a.docs.map(d => ({ ...copy(d.data()), id: d.id })).sort((x, y) => listName(x).localeCompare(listName(y), 'sk', { numeric: true }) || (y.validFrom || '').localeCompare(x.validFrom || ''));
  } catch (e) { console.error(e); clearTimeout(slow); main.innerHTML = '<p class="load">Uložené údaje sa nepodarilo načítať. Obnov stránku.</p>'; return; }
  else { lists = []; notice('Ukladanie nefunguje. Obnov stránku.', true); }
  clearTimeout(slow);
  if (kept?.form && lists.some(l => l.id === kept.form.listId)) { form = unpack(kept.form, lists.find(l => l.id === kept.form.listId)).f; current = kept.current; }
  route();
  await loadUpdates(db, await use('user')); if (location.hash === '#cenniky' && !draft) route(); popup();
}
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data);
