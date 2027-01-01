import { parseEur, eur, eurInput, pct, compute, discountRows } from './pricing.js';
import { openPdf, pdfText, pdfPhotos, pageCanvas, extract, verifier } from './extract.js';
import { buildPdf, quoteModel, skDate } from './quote-pdf.js';
import { loadUpdates, popup, checkLine, bindCheckLine } from './updates.js';
import { panel as aktPanel, napoj as aktNapoj, upozornenia as aktUpozornenia } from '../spolocne/aktualizacia.js';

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
  return { blob: await buildPdf(q, images), lost };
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
const blankCut = () => ({ name: '', type: 'eur', value: '' });
const newForm = list => ({ listId: list?.id ?? '', trim: list ? list.trims.length - 1 : 0, color: '', opts: {}, ask: {}, extras: [], discounts: [blankCut()], final: '', name: '', addr: '', contact: '', date: today(), validTo: today(dealer.days || 14), photo: list?.photos?.[0] || '' });
const expired = l => l.validTo && l.validTo < today();
/** Cenník je neplatný, keď mu skončil dátum alebo už platí jeho náhrada. Maže sa iba ručne. */
const replaced = l => !!l.replacedBy && (l.replacedFrom || '') <= today();
const invalid = l => expired(l) || replaced(l);
const newer = l => lists.find(x => x.id === l.replacedBy);
const sortLists = a => a.sort((x, y) => listName(x).localeCompare(listName(y), 'sk') || (y.validFrom || '').localeCompare(x.validFrom || ''));
const span = l => l.validFrom > today() ? `platí od ${skDate(l.validFrom)}` : replaced(l) ? `nahradený ${skDate(l.replacedFrom)}` : l.validTo ? `${expired(l) ? 'platnosť skončila' : 'platí do'} ${skDate(l.validTo)}` : '';
const listName = l => `${l.brand} ${l.model}`.trim();
const curList = () => lists.find(l => l.id === form.listId);
const optsFor = (l, t) => l.options.map((o, i) => ({ ...o, i })).filter(o => !o.trims?.length || o.trims.includes(l.trims[t].name));
/** Formulár uložený staršou verziou mal jednu zľavu (mode, value). */
function upgrade(f) {
  if (f.discounts) return f;
  const { mode, value = '', ...rest } = f;
  return { ...rest, discounts: [value.trim() && (mode === 'eur' || mode === 'pct') ? { name: '', type: mode, value } : blankCut()], final: mode === 'final' ? value : '' };
}
const introCut = t => t.intro && t.price && t.intro < t.price ? t.price - t.intro : 0;
/** Zľava prevzatá z cenníka sa drží aktuálnej výbavy; keď ju výbava nemá, zmizne. */
function syncIntro() {
  const cut = introCut(curList().trims[form.trim]);
  form.discounts = form.discounts.filter(d => d.auto !== 'intro' || cut);
  for (const d of form.discounts) if (d.auto === 'intro') d.value = eurInput(cut);
}
/** Vlastný obrázok ako JPEG blob. */
async function photoBlob(file) { const src = await toData(await readUrl(file), 1600), bin = atob(src.split(',')[1]); return new Blob([Uint8Array.from(bin, c => c.charCodeAt(0))], { type: 'image/jpeg' }); }
const colorName = c => `${c.kind || 'Farba'} ${c.name}`;
function nextNo() {
  const y = form.date.slice(0, 4) || today().slice(0, 4);
  return `CP-${y}-${String(Math.max(0, ...quotes.filter(q => q.no?.startsWith(`CP-${y}-`)).map(q => Number(q.no.split('-')[2]) || 0)) + 1).padStart(4, '0')}`;
}
function state() {
  const l = curList(), t = l.trims[form.trim], lines = [{ name: `Cenníková cena modelu ${l.model} ${t.name}`, cents: t.price }], chosen = [];
  const c = l.colors[form.color];
  if (c) { const cents = c.price ?? parseEur(form.ask['c' + form.color]); lines.push({ name: colorName(c), cents }); if (cents !== 0) chosen.push(colorName(c)); }
  for (const o of optsFor(l, form.trim)) if (form.opts[o.i]) { lines.push({ name: o.name, cents: o.price ?? parseEur(form.ask['o' + o.i]) }); chosen.push(o.name); }
  for (const x of form.extras) if (x.name.trim() || x.price) { lines.push({ name: x.name.trim() || 'Príplatok', cents: parseEur(x.price) }); chosen.push(x.name.trim() || 'Príplatok'); }
  const r = compute({ lines, discounts: form.discounts, final: form.final, vat: l.vat });
  const q = r.final == null ? null : quoteModel({ list: l, trimIndex: form.trim, lines, result: r, color: c?.name, otherPhoto: !!c && form.photo !== c.photo, chosen, no: current || nextNo(), date: form.date, validTo: form.validTo,
    customer: { name: form.name.trim(), addr: form.addr.trim(), contact: form.contact.trim() }, dealer: { name: dealer.name || '', person: window.claude.predajca(form.predajca).meno, contact: window.claude.predajca(form.predajca).kontakt, logo: dealer.logo || '' }, photo: form.photo });
  return { l, t, c, r, q };
}
function viewQuote() {
  if (!lists.length) { main.innerHTML = `<h1>Začni cenníkom</h1><p>Nahraj PDF cenník auta. Appka z neho vytiahne výbavy, ceny a parametre a ty ich pred použitím skontroluješ.</p><a class="btn main" href="#cenniky">Nahrať cenník</a>`; return; }
  if (!form || !curList()) form = newForm(lists.find(x => !invalid(x)) || lists[0]);
  const l = curList(); if (!l.trims[form.trim]) form.trim = 0; form = upgrade(form); syncIntro();
  main.innerHTML = `<h1>Nová ponuka</h1><div class="two"><form id="qf" novalidate>
  <div id="warns"></div><h2>Auto</h2><div class="g2">
  <label>Cenník<select id="f-list">${[['Platné', lists.filter(x => !invalid(x))], ['Neplatné', lists.filter(invalid)]].map(([n, a]) => a.length ? `<optgroup label="${n}">${a.map(x => `<option value="${esc(x.id)}"${x.id === l.id ? ' selected' : ''}>${esc(listName(x))}${span(x) ? `, ${esc(span(x))}` : ''}</option>`).join('')}</optgroup>` : '').join('')}</select></label>
  <label>Výbava<select id="f-trim">${l.trims.map((t, i) => `<option value="${i}"${i === form.trim ? ' selected' : ''}>${esc(t.name)}, ${t.price == null ? 'bez ceny' : esc(eur(t.price))}</option>`).join('')}</select></label></div>
  <label style="margin-top:12px">Farba<select id="f-color"><option value="">Neuvedená</option>${l.colors.map((c, i) => `<option value="${i}"${String(i) === form.color ? ' selected' : ''}>${esc(c.name)}, ${c.price == null ? 'cena chýba v cenníku' : c.price ? '+ ' + esc(eur(c.price)) : 'bez príplatku'}</option>`).join('')}</select></label><div id="askc"></div><div id="cph" aria-live="polite"></div>
  <h2>Príplatky</h2><div id="opts"></div><div id="extras"></div><button type="button" class="link" id="addx">Pridať vlastný príplatok</button>
  <h2>Cena</h2><p class="hint" style="margin:0 0 8px">Pridaj toľko zliav, koľko potrebuješ. Každá sa počíta z cenníkovej ceny s príplatkami a spolu sa sčítajú.</p><div id="cuts"></div><button type="button" class="link" id="addd">Pridať ďalšiu zľavu</button><div id="intro"></div>
  <label style="margin-top:12px">Výsledná cena s DPH v € (nepovinné)<input id="f-final" inputmode="decimal" autocomplete="off" value="${esc(form.final)}"></label><p class="hint">Ak ju zadáš, rozdiel sa v ponuke ukáže ako zľava.</p><p class="bad" id="perr" role="alert"></p><div class="sum" id="sum"></div>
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
    if (el.id === 'cphf') return addColorPhoto(el);
    if (el.name === 'photo') { form.photo = el.value; drawPhotos(); $('#photos input:checked')?.focus(); }
    else if (id === 'f-list') { const keep = form; form = { ...newForm(lists.find(x => x.id === el.value)), name: keep.name, addr: keep.addr, contact: keep.contact, date: keep.date, validTo: keep.validTo, predajca: keep.predajca }; return viewQuote(); }
    else if (id === 'f-trim') { form.trim = Number(el.value); drawOpts(); syncIntro(); drawCuts(); }
    else if (id === 'f-color') { form.color = el.value; form.photo = curList().colors[form.color]?.photo || l.photos?.[0] || ''; drawAsk(); drawPhotos(); }
    else if (el.dataset.opt) { form.opts[el.dataset.opt] = el.checked; drawOpts(); $(`[data-opt="${el.dataset.opt}"]`)?.focus(); }
    else if (el.dataset.ask) form.ask[el.dataset.ask] = el.value;
    else if (el.dataset.d) { const [i, k] = el.dataset.d.split('.'), d = form.discounts[i]; d[k] = el.value; if (k !== 'name') delete d.auto; }
    else if (el.dataset.x) { const [i, k] = el.dataset.x.split('.'); form.extras[i][k] = el.value; }
    else if (id === 'f-predajca') { form.predajca = el.value; window.claude.zapamatajPredajcu(el.value); el.querySelector('[value=""]')?.remove(); }
    else if (id?.startsWith('f-')) form[id.slice(2)] = el.value;
    refresh();
  });
  f.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'addx') { form.extras.push({ name: '', price: '' }); drawExtras(); $(`[data-x="${form.extras.length - 1}.name"]`).focus(); }
    if (b.dataset.rmx) { form.extras.splice(b.dataset.rmx, 1); drawExtras(); refresh(); }
    if (b.id === 'addd') { form.discounts.push(blankCut()); drawCuts(); refresh(); $(`[data-d="${form.discounts.length - 1}.name"]`).focus(); }
    if (b.dataset.rmd) { form.discounts.splice(b.dataset.rmd, 1); drawCuts(); refresh(); $('#addd').focus(); }
    if (b.id === 'usecph') { form.photo = l.colors[form.color].photo; drawPhotos(); refresh(); }
    if (b.id === 'fresh') { form = newForm(curList()); current = null; viewQuote(); }
    if (b.id === 'usenew') { const k = form; form = { ...newForm(newer(curList())), name: k.name, addr: k.addr, contact: k.contact, date: k.date, validTo: k.validTo, predajca: k.predajca }; viewQuote(); }
    if (b.id === 'useintro') { const d = { name: 'Uvádzacia zľava', type: 'eur', value: '', auto: 'intro' }, i = form.discounts.findIndex(x => !x.name.trim() && !x.value.trim()); i < 0 ? form.discounts.push(d) : form.discounts[i] = d; syncIntro(); drawCuts(); refresh(); }
    if (b.dataset.keep) { const i = Number(b.dataset.keep), cents = parseEur(form.ask['c' + i]); if (cents == null) return notice('Najprv zadaj platnú sumu.', true); const n = copy(curList()); n.colors[i].price = cents; n.colors[i].why = 'Doplnené ručne.'; await store(n); notice('Príplatok je uložený v cenníku.'); viewQuote(); }
  });
  f.addEventListener('submit', async e => {
    e.preventDefault(); const b = $('#dl'), { q, l } = state(); if (!q || b.disabled) return;
    if ($('#f-predajca').options.length > 1 && !$('#f-predajca').value) { $('#f-predajca').focus(); return notice('Vyber, kto robí ponuku.', true); }
    b.disabled = true; b.textContent = 'Pripravujem PDF…';
    try {
      const saved = copy(form), nova = !current; if (nova) q.no = await window.claude.cislo(q.no);
      await storeQuote({ ...q, listId: l.id, form: { ...saved, predajca: window.claude.predajca(form.predajca).id }, predajca: window.claude.predajca(form.predajca).id, savedAt: Date.now() }); current = q.no; const lost = await save(q);
      notice(lost ? `Ponuka ${q.no} je uložená, ale fotka auta sa nenačítala a v PDF chýba.` : `Ponuka ${q.no} je stiahnutá a uložená.`, lost);
    } catch (x) { console.error(x); notice(saveError(x), true); }
    if (b.isConnected) { b.disabled = false; b.textContent = 'Stiahnuť PDF ponuku'; refresh(); }
  });
  drawAsk(); drawPhotos(); drawOpts(); drawExtras(); drawCuts(); refresh(true);
}
function drawAsk() {
  const c = curList().colors[form.color], box = $('#askc');
  box.innerHTML = c && c.price == null ? `<label style="margin-top:12px">Príplatok za ${esc(c.name)} s DPH<input class="miss" inputmode="decimal" data-ask="c${form.color}" value="${esc(form.ask['c' + form.color])}" placeholder="napríklad 990"></label><p class="hint">Cenník túto cenu neuvádza. Ak je bez príplatku, napíš 0.</p><button type="button" class="link" data-keep="${form.color}">Zapamätať v cenníku</button>` : '';
}
function drawOpts() {
  const o = optsFor(curList(), form.trim);
  $('#opts').innerHTML = o.map(o => `<label class="pick"><input type="checkbox" data-opt="${o.i}"${form.opts[o.i] ? ' checked' : ''}><span>${esc(o.name)}</span><em>${o.price == null ? 'cena chýba' : o.price ? esc(eur(o.price)) : 'bez príplatku'}</em></label>${o.price == null && form.opts[o.i] ? `<label>Cena: ${esc(o.name)}<input class="miss" inputmode="decimal" data-ask="o${o.i}" value="${esc(form.ask['o' + o.i])}"></label>` : ''}`).join('') || '<p class="mut">Cenník pre túto výbavu nemá príplatky.</p>';
}
function drawExtras() { $('#extras').innerHTML = form.extras.map((x, i) => `<div class="row" style="margin-top:8px"><input aria-label="Názov príplatku" placeholder="Názov, napr. zimné kolesá" data-x="${i}.name" value="${esc(x.name)}"><input aria-label="Cena príplatku" inputmode="decimal" placeholder="Cena €" data-x="${i}.price" value="${esc(x.price)}"><button type="button" class="x" data-rmx="${i}" aria-label="Odstrániť príplatok">✕</button></div>`).join(''); }
function drawCuts() {
  $('#cuts').innerHTML = form.discounts.map((d, i) => `<div class="row cut"><input aria-label="Názov zľavy ${i + 1}" placeholder="Názov, napr. zľava za výkup" data-d="${i}.name" value="${esc(d.name)}"><input aria-label="Výška zľavy ${i + 1}" inputmode="decimal" autocomplete="off" placeholder="Výška" data-d="${i}.value" value="${esc(d.value)}"><select aria-label="Jednotka zľavy ${i + 1}" data-d="${i}.type"><option value="eur"${d.type === 'eur' ? ' selected' : ''}>€</option><option value="pct"${d.type === 'pct' ? ' selected' : ''}>%</option></select><button type="button" class="x" data-rmd="${i}" aria-label="Odstrániť zľavu ${i + 1}">✕</button></div>`).join('');
}
/** Výber fotky; obrázok zvolenej farby je prvý. Keď fotka farbe nezodpovedá, appka to povie. */
function drawPhotos() {
  const l = curList(), c = l.colors[form.color], a = [...new Set([c?.photo, ...(l.photos || []), form.photo].filter(Boolean))];
  $('#photos').innerHTML = a.length ? `<h2>Fotka v ponuke</h2><div class="ph">${a.map((p, i) => `<label><input type="radio" name="photo" value="${esc(p)}"${form.photo === p ? ' checked' : ''}><img src="${esc(blobUrl(p))}" alt="${p === c?.photo ? `Farba ${esc(c.name)}` : `Fotka ${i + 1}`}"></label>`).join('')}</div>` : '';
  $('#cph').innerHTML = !c || (c.photo && form.photo === c.photo) ? '' : c.photo ? `<p class="hint">V ponuke je iná fotka, auto na nej môže mať inú farbu. <button type="button" class="link" id="usecph">Použiť obrázok zvolenej farby</button></p>`
    : `<p class="note" style="margin:12px 0 0">Obrázok auta vo farbe ${esc(c.name)} zatiaľ nemám${form.photo ? ', v ponuke ostáva bežná fotka' : ''}.</p><div class="bar" style="margin:10px 0 0"><label class="btn">Pridať obrázok tejto farby<input type="file" id="cphf" accept="image/jpeg,image/png,image/webp"></label></div>`;
}
async function addColorPhoto(el) {
  const file = el.files[0], id = form.listId, i = form.color; if (!file) return;
  try {
    const blob = await photoBlob(file); if (!assets) throw new Error('assets');
    const photo = (await assets.upload(blob)).id, n = copy(lists.find(x => x.id === id)); n.colors[i].photo = photo; await store(n);
    if (form.listId === id && form.color === i) form.photo = photo;
    notice('Obrázok farby je uložený v cenníku.'); if ($('#qf')) { drawPhotos(); refresh(); }
  } catch (e) { console.error(e); notice('Obrázok sa nepodarilo uložiť. Skús JPG alebo PNG.', true); }
}
let pvT;
function refresh(now) {
  const { l, t, r, q } = state();
  $('#perr').textContent = r.error || (r.missing ? `Doplň cenu: ${r.missing.join(', ')}.` : ''); document.querySelectorAll('#cuts [data-d$=".value"]').forEach((el, i) => el.classList.toggle('err', r.bad === i)); $('#f-final').classList.toggle('err', r.bad === 'final');
  const cut = introCut(t), has = form.discounts.some(d => d.auto === 'intro');
  $('#intro').innerHTML = cut && !has ? `<p class="hint">Uvádzacia cena ${esc(t.name)} je ${esc(eur(t.intro))}${t.introNote ? ` (${esc(t.introNote)})` : ''}, teda o ${esc(eur(cut))} menej. <button type="button" class="link" id="useintro">Pridať ako zľavu</button></p>` : '';
  $('#sum').innerHTML = `<div><span>Cenníková cena s príplatkami</span><span>${r.total == null ? '–' : esc(eur(r.total))}</span></div>${r.final == null ? '<div><span>Zľavy</span><span>–</span></div>' : discountRows(r).map(([n, c]) => `<div><span>${esc(n)}</span><span>−${esc(eur(c))}</span></div>`).join('')}<div class="big"><span>Výsledná cena s DPH</span>${r.final == null ? '–' : esc(eur(r.final))}</div><div><span>Bez DPH</span><span>${r.final == null ? '–' : esc(eur(r.net))}</span></div>`;
  $('#warns').innerHTML = (replaced(l) ? `<p class="note">Tento cenník je neplatný, od ${esc(skDate(l.replacedFrom))} ho nahradil nový.${newer(l) ? ' <button type="button" class="link" id="usenew">Použiť nový cenník</button>' : ''}</p>` : l.validFrom > today() ? `<p class="note">Tento cenník platí až od ${esc(skDate(l.validFrom))}.</p>` : expired(l) ? `<p class="note">Tento cenník platil do ${esc(skDate(l.validTo))}. Over, či ceny ešte platia, alebo nahraj nový.</p>` : form.validTo && l.validTo && form.validTo > l.validTo ? `<p class="note">Ponuka platí do ${esc(skDate(form.validTo))}, ale cenník končí ${esc(skDate(l.validTo))}.</p>` : '') + (!dealer.name ? '<p class="note">V ponuke zatiaľ chýba predajca. <a href="#udaje">Doplniť údaje a logo</a></p>' : '');
  $('#dl').disabled = !q; $('#dlh').textContent = current ? `Upravuješ ponuku ${current}. Ďalšie stiahnutie ju prepíše, pre novú klikni na Začať odznova.` : `Číslo ponuky bude ${nextNo()}, ak medzitým neuloží ponuku kolega. Stiahnutá ponuka sa uloží aj medzi uložené.`;
  try { sessionStorage.setItem('form-cina', JSON.stringify({ form, current })); } catch { }
  window.claude?.hot?.snapshot?.(() => ({ form, current }));
  clearTimeout(pvT); const box = $('#pv');
  if (!q) { previewN++; box.innerHTML = '<p>Náhľad sa ukáže, keď bude cena úplná.</p>'; return; }
  pvT = setTimeout(() => box.isConnected && preview(q, box), now === true ? 0 : 400);
}

/* ---------- Ukladanie ---------- */
async function store(l) {
  const { id, ...data } = l;
  if (db) await db.doc('lists/' + id).set(data);
  const i = lists.findIndex(x => x.id === id); i < 0 ? lists.push(l) : lists[i] = l;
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
  obnov: async () => { lists = sortLists((await db.collection('lists').get()).docs.map(d => ({ ...copy(d.data()), id: d.id }))); }, skontroluj: d => { draft = d; viewReview(); scrollTo(0, 0); }
};
function viewLists() {
  if (draft) return viewReview();
  const row = l => `<div class="item"><div><strong>${esc(listName(l))}</strong><br><small>${esc(l.trims.map(t => t.name).join(', '))}${span(l) ? ` · ${esc(span(l))}` : ''}</small></div><button data-edit="${esc(l.id)}">Upraviť</button><button class="x" data-del="${esc(l.id)}">Vymazať</button></div>`;
  const valid = sortLists(lists.filter(l => !invalid(l))), old = sortLists(lists.filter(invalid));
  main.innerHTML = `<h1>Cenníky</h1><p>Nové a zmenené cenníky dopĺňa aj týždenná kontrola webov.</p>
  ${aktPanel()}<div id="prog" aria-live="polite"></div>
  ${checkLine()}${valid.map(row).join('')}${old.length ? `<h2>Neplatné cenníky</h2><p class="hint">Ostávajú tu, kým ich nevymažeš. Uložené ponuky z vymazaného cenníka sa už nedajú upraviť, dajú sa len stiahnuť.</p>${old.map(row).join('')}` : ''}${lists.length ? '' : '<p class="mut">Zatiaľ tu nie je žiadny cenník.</p>'}`; bindCheckLine(); aktNapoj(AKT);
  if (busy) progress();
  main.querySelectorAll('[data-edit]').forEach(b => b.onclick = async () => { const l = copy(lists.find(x => x.id === b.dataset.edit)); draft = { list: l, text: '', doc: null, photos: (l.photos || []).map(p => ({ src: p, on: true })), edit: true }; viewReview(); if (l.pdf) try { draft.doc = await openPdf(new Uint8Array(await (await fetch(blobUrl(l.pdf))).arrayBuffer())); draft.text = await pdfText(draft.doc); if (draft?.list === l) viewReview(); } catch (e) { console.warn('zdrojové PDF', e); } });
  main.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Naozaj vymazať?'; return; }
    try { if (db) await db.doc('lists/' + b.dataset.del).delete(); lists = lists.filter(l => l.id !== b.dataset.del); viewLists(); } catch { notice('Cenník sa nepodarilo vymazať. Skús to znova.', true); }
  });
}
function progress() {
  const p = $('#prog'); if (!p) return; if (!busy) return p.innerHTML = '';
  p.innerHTML = `<p>${esc(busy.text)}</p><progress max="100" value="${busy.v}"></progress><div class="bar"><button id="stop">Zastaviť</button></div>`; $('#stop').onclick = () => busy?.ctl.abort();
}
const step = (v, text) => { if (busy) { Object.assign(busy, { v, text }); progress(); } };
const READ_ERR = { cancelled: 'Čítanie je zastavené.', scan: 'V tomto PDF nie je text a obrázky sa tu nedajú prečítať. Skús cenník stiahnutý priamo od importéra.', no_trims: 'V PDF som nenašiel žiadnu výbavu s cenou. Je to cenník jedného modelu?', not_granted: 'Na čítanie cenníka treba appke povoliť používanie Claude. Obnov stránku a povoľ to.', sampling_disabled: 'Claude nie je na tomto účte dostupný.', rate_limited: 'Claude má teraz vyčerpaný limit. Skús to neskôr.', invalid_json: 'Cenník sa nepodarilo prečítať celý. Skús to ešte raz. Ak je v ňom viac modelov, nahraj každý zvlášť.', PasswordException: 'PDF je chránené heslom.', InvalidPDFException: 'Tento súbor nie je platné PDF.' };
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
    // Obrázky farieb sa prevezmú zo staršieho cenníka rovnakého modelu, ak sa farba volá rovnako.
    for (const c of list.colors) { const p = lists.filter(x => listName(x).toLowerCase() === listName(list).toLowerCase()).flatMap(x => x.colors).find(x => x.photo && x.name.trim().toLowerCase() === c.name.trim().toLowerCase())?.photo; if (p) c.photo = p; }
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
  const body = `<h2>Model</h2><div class="g2">${lab('Značka', 'brand')}${lab('Model', 'model')}${lab('Platí od', 'validFrom', { type: 'date' })}${lab('Platí do', 'validTo', { type: 'date' })}</div>
  <h2>Výbavy a ceny s DPH</h2>${l.trims.map((t, i) => { const off = t.price != null && t.priceNet != null && Math.abs(t.priceNet * (100 + l.vat) / 100 - t.price) > 150; return `<div class="trim"><div class="g3">${lab('Názov', `trims.${i}.name`)}${lab('Cenníková cena €', `trims.${i}.price`, { money: 1 })}${lab('Uvádzacia cena €', `trims.${i}.intro`, { money: 1 })}</div>${off ? `<p class="bad">Cena bez DPH v cenníku (${esc(eur(t.priceNet))}) k tejto cene nesedí.</p>` : ''}<details><summary>Prehľad na titulnej strane</summary>${t.facts.map((_, k) => `<div class="g2" style="margin-bottom:8px">${inp(`trims.${i}.facts.${k}.v`, 'Hodnota', { num: 1 })}${inp(`trims.${i}.facts.${k}.l`, 'Popis')}</div>`).join('')}</details></div>`; }).join('')}
  <h2>Farby</h2><p class="hint">Prázdna cena znamená, že si ju appka pri ponuke vypýta. Bez príplatku je 0. Obrázok farby sa ukáže v ponuke, keď túto farbu vyberieš.</p>${l.colors.map((c, i) => `<div class="row">${inp(`colors.${i}.name`, 'Farba')}${inp(`colors.${i}.price`, `Príplatok ${c.name}`, { money: 1, ph: 'vypýtať' })}${rm('colors', i)}</div><div class="cp">${c.photo ? `<img src="${esc(blobUrl(c.photo))}" alt="Obrázok farby ${esc(c.name)}">` : '<span class="mut">Bez obrázka</span>'}<label class="btn sm">${c.photo ? 'Vymeniť' : 'Pridať obrázok'}<input type="file" data-cp="${i}" accept="image/jpeg,image/png,image/webp"></label>${c.photo ? `<button type="button" class="x" data-rmcp="${i}">Odobrať</button>` : ''}</div>${c.why ? `<p class="hint" style="margin:-4px 0 10px">${esc(c.why)}</p>` : ''}`).join('')}<button type="button" class="link" data-add="colors">Pridať farbu</button>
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
    const el = e.target; if (el.dataset.cp) return colorPic(el);
    if (el.dataset.ph) { draft.photos[el.dataset.ph].on = el.checked; return again(); }
    if (!el.dataset.p) return;
    if ('m' in el.dataset) { const c = el.value.trim() ? parseEur(el.value) : null; el.classList.toggle('err', !!el.value.trim() && c == null); el.classList.toggle('miss', !el.value.trim()); el.dataset.bad = el.value.trim() && c == null ? 1 : ''; if (!el.dataset.bad) put(l, el.dataset.p, c); }
    else { el.classList.remove('err'); put(l, el.dataset.p, el.value); }
  });
  f.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.rm) { const [k, i] = b.dataset.rm.split('.'); l[k].splice(i, 1); again(); }
    if (b.dataset.rmcp) { delete l.colors[b.dataset.rmcp].photo; again(); }
    if (b.dataset.add) { const k = b.dataset.add, g = l[k].at?.(-1)?.g || 'Ostatné'; l[k].push({ colors: { name: '', kind: '', price: null, why: '' }, options: { name: '', price: null, trims: [] }, warranty: '', equipment: { g, l: '', v: l.trims.map(() => '●') }, specs: { g, l: '', u: '', v: l.trims.map(() => '') } }[k]); again(); }
    if (b.id === 'no') { draft = null; viewLists(); scrollTo(0, 0); }
  });
  const colorPic = async el => { try { const c = l.colors[el.dataset.cp], blob = await photoBlob(el.files[0]); c.photo = URL.createObjectURL(blob); (draft.pics ??= new Map()).set(c.photo, blob); again(); } catch { notice('Obrázok sa nepodarilo načítať. Skús JPG alebo PNG.', true); } };
  $('#addph').onchange = async e => { try { const blob = await photoBlob(e.target.files[0]); draft.photos.unshift({ blob, src: URL.createObjectURL(blob), on: true }); again(); } catch { notice('Fotku sa nepodarilo načítať. Skús JPG alebo PNG.', true); } };
  f.addEventListener('submit', async e => {
    e.preventDefault(); const wrong = f.querySelector('[data-bad="1"]'); if (wrong) { wrong.focus(); return notice('Označená suma nie je platné číslo.', true); }
    if (!l.model.trim() || l.trims.some(t => !t.name.trim())) return notice('Doplň názov modelu a výbavy.', true);
    const b = $('#ok'); b.disabled = true; b.textContent = 'Ukladám…'; let lost = false;
    try {
      const ids = [];
      for (const p of draft.photos.filter(p => p.on)) { if (!p.blob) ids.push(p.src); else if (assets) try { p.id ??= (await assets.upload(p.blob)).id; ids.push(p.id); } catch (x) { console.warn(x); lost = true; } else lost = true; }
      if (draft.file && assets && !l.pdf) try { l.pdf = (await assets.upload(draft.file)).id; } catch (x) { console.warn(x); }
      for (const c of l.colors) if (c.photo?.startsWith('blob:')) try { c.photo = (await assets.upload(draft.pics.get(c.photo))).id; } catch (x) { console.warn(x); delete c.photo; lost = true; }
      l.photos = ids; for (const k of ['colors', 'options']) l[k] = l[k].filter(x => x.name.trim()); for (const k of ['equipment', 'specs']) l[k] = l[k].filter(x => x.l.trim()); l.warranty = l.warranty.filter(w => w.trim());
      if (draft.auto) Object.assign(l, await draft.auto(copy(l))); else await store(copy(l)); draft = null; form = { ...newForm(l), ...(form ? { name: form.name, addr: form.addr, contact: form.contact } : {}) }; current = null;
      notice(lost ? 'Cenník je uložený, ale niektoré fotky sa uložiť nepodarilo.' : 'Cenník je uložený.', lost); location.hash = '#ponuka'; scrollTo(0, 0);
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
    if (b.dataset.open) { if (!lists.some(l => l.id === q.listId)) return notice('Cenník k tejto ponuke už nie je uložený. PDF sa dá stále stiahnuť.', true); form = upgrade(copy(q.form)); current = mozem(q) ? q.no : null; form.predajca = current ? q.predajca || window.claude.najdiPredajcu(q.dealer?.person) : ''; if (!current) { form.date = today(); form.validTo = today(dealer.days || 14); notice('Ponuka kolegu ostane bez zmeny. Táto sa uloží ako nová s vlastným číslom.'); } location.hash = '#ponuka'; }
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
  if (!kept?.form) try { kept = JSON.parse(sessionStorage.getItem('form-cina')); } catch { }
  const slow = setTimeout(() => { if (!lists) main.innerHTML = '<p class="load">Údaje sa ešte nenačítali. Skúšam ďalej, skontroluj pripojenie.</p>'; }, 10000);
  use('sample').then(x => sample = x); use('assets').then(x => assets = x); use('downloads').then(x => downloads = x);
  db = await use('db');
  if (db) try {
    const [a, b, c] = await Promise.all([db.collection('lists').get(), db.collection('quotes').get(), db.doc('settings/main').get()]);
    quotes = b.docs.map(d => copy(d.data())).sort((x, y) => y.savedAt - x.savedAt); if (c.exists) dealer = copy(c.data());
    lists = sortLists(a.docs.map(d => ({ ...copy(d.data()), id: d.id })));
  } catch (e) { console.error(e); clearTimeout(slow); main.innerHTML = '<p class="load">Uložené údaje sa nepodarilo načítať. Obnov stránku.</p>'; return; }
  else { lists = []; notice('Ukladanie nefunguje. Obnov stránku.', true); }
  clearTimeout(slow);
  if (kept?.form && lists.some(l => l.id === kept.form.listId)) { form = upgrade(kept.form); current = kept.current; }
  route();
  await loadUpdates(db, await use('user')); if (location.hash === '#cenniky' && !draft) route(); popup();
}
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data);
