#!/usr/bin/env python3
"""Vyrobí priečinky cina/ a skoda/ zo zdrojov appiek v Claude.
Použitie: python3 -I nastroje/postav.py kod ZDROJ_CINA ZDROJ_SKODA
          python3 -I nastroje/postav.py cenniky cina|skoda EXPORT_DB... [--obrazky PRIECINOK]
EXPORT_DB = súbory z db_list (as_file) pre lists, settings, updates. Obrázky: <id>.jpg."""
import json, shutil, sys, re, os
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent

def swap(s, old, new, name, n=1):
    if s.count(old) != n: sys.exit(f'{name}: čakal som {n}x, našiel {s.count(old)}x: {old[:90]}')
    return s.replace(old, new)
def cut(s, start, end, new, name):
    i = s.find(start); j = s.find(end, i)
    if i < 0 or j < 0 or s.count(start) != 1: sys.exit(f'{name}: nenašiel som {start[:90]}')
    return s[:i] + new + s[j:]

def kod(app, src):
    out = ROOT / app; src = Path(src); out.mkdir(exist_ok=True)
    for p in src.iterdir():
        if p.is_dir(): shutil.copytree(p, out / p.name, dirs_exist_ok=True, copy_function=shutil.copyfile)
        else: shutil.copyfile(p, out / p.name)
    s = (out / 'app.js').read_text()
    s = cut(s, 'const blobUrl = id =>', '\n', 'const blobUrl = id => window.claude.obrazok(id);', app)
    s = swap(s, "sessionStorage.getItem('form')", f"sessionStorage.getItem('form-{app}')", app)
    s = swap(s, "sessionStorage.setItem('form'", f"sessionStorage.setItem('form-{app}'", app)
    s = cut(s, 'const saveError = e =>', '\n', "const saveError = e => e?.code === 'db' ? 'Ponuka sa neuložila, preto sa ani nestiahla. Skontroluj internet a skús to znova.' : 'PDF sa nepodarilo vytvoriť. Skús to znova.';", app)
    # Najprv číslo a uloženie do databázy, až potom PDF: zákazník nedostane ponuku, ktorá nie je uložená.
    s = swap(s, 'lost = await save(q); current = q.no;', "nova = !current; if (nova) q.no = await window.claude.cislo(q.no);", app)
    s = swap(s, 'savedAt: Date.now() });', 'savedAt: Date.now() }); current = q.no; const lost = await save(q);', app)
    s = cut(s, 'async function storeQuote(q) {', '\n}', """async function storeQuote(q) {
  if (db) await db.doc('quotes/' + q.no).set(copy(q));
  const i = quotes.findIndex(x => x.no === q.no); q = { ...q, autor: quotes[i]?.autor ?? window.claude.meno, moja: quotes[i]?.moja ?? true }; i < 0 ? quotes.unshift(q) : quotes[i] = q;""", app)
    s = swap(s, 'Číslo ponuky bude ${nextNo()}.', 'Číslo ponuky bude ${nextNo()}, ak medzitým neuloží ponuku kolega.', app)
    # Uložené ponuky: kto ju spravil, čerstvý zoznam pri otvorení, cudzia ponuka sa otvorí ako kópia.
    s = swap(s, '${esc(skDate(q.date))}</small>', "${esc(skDate(q.date))}${q.autor ? ` · ${esc(q.autor)}` : ''}</small>", app)
    s = swap(s, '[q.no, q.title, q.customer?.name]', '[q.no, q.title, q.customer?.name, q.autor]', app)
    s = swap(s, '<button data-open="${esc(q.no)}">Upraviť</button><button class="x" data-del="${esc(q.no)}">Vymazať</button>',
             '<button data-open="${esc(q.no)}">${mozem(q) ? \'Upraviť\' : \'Použiť ako vzor\'}</button>${mozem(q) ? `<button class="x" data-del="${esc(q.no)}">Vymazať</button>` : \'\'}', app)
    s = swap(s, 'current = q.no; ' + ('location' if app == 'cina' else 'if (lost.length)'), "current = mozem(q) ? q.no : null; if (!current) { form.date = today(); form.validTo = today(dealer.days || 14); notice('Ponuka kolegu ostane bez zmeny. Táto sa uloží ako nová s vlastným číslom.'); } " + ('location' if app == 'cina' else 'if (lost.length)'), app)
    s = swap(s, 'function viewSaved() {', """const mozem = q => q.moja || window.claude.rola === 'spravca';
async function obnovPonuky() {
  try {
    const stav = a => JSON.stringify(a.map(q => [q.no, q.savedAt])), pred = stav(quotes), n = (await db.collection('quotes').get()).docs.map(d => copy(d.data())).sort((x, y) => y.savedAt - x.savedAt);
    if (stav(n) !== pred) { quotes = n; if (location.hash === '#ulozene' && !$('#find')?.value) viewSaved(); }
  } catch (e) { console.warn(e); notice('Ponuky kolegov sa nepodarilo obnoviť, zoznam nemusí byť aktuálny.', true); }
}
function viewSaved() {""", app)
    s = swap(s, "addEventListener('hashchange', () => { route(); scrollTo(0, 0); });", "addEventListener('hashchange', () => { route(); scrollTo(0, 0); if (lists && db && location.hash === '#ulozene') obnovPonuky(); });", app)
    # Predajcovia: zoznam a účty kreslí spolocne/predajcovia.js, firemné údaje mení len správca.
    s = swap(s, '<h1>Predajca</h1><p>Tieto údaje sa objavia v každej ponuke.</p><form id="df" style="max-width:640px">', '<h1>Predajcovia</h1><div id="ludia"></div><section id="firma"><h2>Firma</h2><p>Tieto údaje sú spoločné a objavia sa v každej ponuke.</p><form id="df" style="max-width:640px">', app)
    s = swap(s, '<label>Kontaktná osoba<input id="d-person" value="${esc(s.person)}"></label><label>E-mail alebo telefón<input id="d-contact" value="${esc(s.contact)}"></label>', '', app)
    s = swap(s, '<button class="main">Uložiť údaje</button></div></form>`;', '<button class="main">Uložiť údaje firmy</button></div></form></section>`;\n  window.claude.strankaPredajcov($(\'#ludia\'), notice);', app)
    s = swap(s, "person: $('#d-person').value.trim(), contact: $('#d-contact').value.trim(), ", '', app)
    s = swap(s, 'Údaje predajcu sú uložené.', 'Údaje firmy sú uložené.', app)
    s = swap(s, "person: dealer.person || '', contact: dealer.contact || ''", "person: window.claude.predajca(form.predajca).meno, contact: window.claude.predajca(form.predajca).kontakt", app)
    s = swap(s, '<h2>Zákazník</h2>', """<h2>Predajca</h2><label>Kto robí ponuku<select id="f-predajca">${window.claude.predajca(form.predajca).id ? '' : '<option value="">Vyber predajcu</option>'}${window.claude.predajcovia(form.predajca).map(p => `<option value="${esc(p.id)}"${p.id === window.claude.predajca(form.predajca).id ? ' selected' : ''}>${esc(p.meno)}</option>`).join('')}</select></label>
  <h2>Zákazník</h2>""", app)
    s = swap(s, "    else if (id?.startsWith('f-')) form[id.slice(2)] = el.value;", "    else if (id === 'f-predajca') { form.predajca = el.value; window.claude.zapamatajPredajcu(el.value); el.querySelector('[value=\"\"]')?.remove(); }\n    else if (id?.startsWith('f-')) form[id.slice(2)] = el.value;", app)
    s = swap(s, "if (!q || b.disabled) return;", "if (!q || b.disabled) return;\n    if ($('#f-predajca').options.length > 1 && !$('#f-predajca').value) { $('#f-predajca').focus(); return notice('Vyber, kto robí ponuku.', true); }", app)
    s = swap(s, 'date: keep.date, validTo: keep.validTo', 'date: keep.date, validTo: keep.validTo, predajca: keep.predajca', app)
    s = swap(s, 'date: k.date, validTo: k.validTo', 'date: k.date, validTo: k.validTo, predajca: k.predajca', app)
    s = swap(s, 'form: saved, savedAt: Date.now() }', 'form: { ...saved, predajca: window.claude.predajca(form.predajca).id }, predajca: window.claude.predajca(form.predajca).id, savedAt: Date.now() }', app)
    # Staršia ponuka predajcu v údajoch nemá, nájde sa podľa mena. Vzor od kolegu dostane toho, kto ho použil.
    s = swap(s, 'current = mozem(q) ? q.no : null;', "current = mozem(q) ? q.no : null; form.predajca = current ? q.predajca || window.claude.najdiPredajcu(q.dealer?.person) : '';", app)
    s = swap(s, "${q.autor ? ` · ${esc(q.autor)}` : ''}</small>", "${q.dealer?.person ? ` · ${esc(q.dealer.person)}` : ''}${q.autor && q.autor !== q.dealer?.person ? ` · vytvoril účet ${esc(q.autor)}` : ''}</small>", app)
    s = swap(s, 'q.customer?.name, q.autor]', 'q.customer?.name, q.autor, q.dealer?.person]', app)
    q = (out / 'quote-pdf.js').read_text(); (out / 'quote-pdf.js').write_text(swap(q, '[q.dealer.person, q.dealer.contact]', "[q.dealer.person, ...(q.dealer.contact || '').split('\\n')]", app))
    s = re.sub(r"notice\('Ukladanie tu nefunguje\.[^']*', true\)", "notice('Ukladanie nefunguje. Obnov stránku.', true)", s)
    if app == 'cina':
        s = swap(s, '<p>Nahraj cenník jedného modelu v PDF. Čítanie trvá jednu až tri minúty a pred uložením všetko skontroluješ.</p>', '<p>Nové a zmenené cenníky dopĺňa aj týždenná kontrola webov.</p>', app)
        s = cut(s, '<div class="bar"><label class="btn main">Nahrať PDF cenník', '<div id="prog"', '', app)
        s = swap(s, "  $('#up').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) upload(f); };\n", '', app)
    else:
        s = swap(s, '<p>Nový cenník nahraj aj', '<p class="lenspravca">Nový cenník nahraj aj', app)
        s = swap(s, "sampling_disabled: 'Claude nie je na tomto účte dostupný.'", "sampling_disabled: 'Toto PDF nemá rozloženie cenníka Škoda, appka ho nevie prečítať.'", app)
    # Tlačidlo Aktualizovať cenníky (spolocne/aktualizacia.js)
    s = swap(s, "import { loadUpdates, popup, checkLine, bindCheckLine } from './updates.js';", "import { loadUpdates, popup, checkLine, bindCheckLine } from './updates.js';\nimport { panel as aktPanel, napoj as aktNapoj, upozornenia as aktUpozornenia } from '../spolocne/aktualizacia.js';", app)
    s = swap(s, '/* ---------- Cenníky ---------- */', '''/* ---------- Cenníky ---------- */
const AKT = {
  lists: () => lists, busy: () => busy, openPdf, pdfText, notice, krok: (v, t) => step(v, t),
  zacni: text => { busy = { ctl: new AbortController(), v: 2, text }; notice(''); $('#akt').disabled = true; progress(); return busy.ctl.signal; },
  hotovo: () => { busy = null; AKT.zobraz(); }, zobraz: () => { if (location.hash === '#cenniky' && !draft) viewLists(); },
  obnov: async () => { ZORAD }, skontroluj: d => { draft = d; viewReview(); scrollTo(0, 0); }SKODA
};'''.replace('ZORAD', "lists = sortLists((await db.collection('lists').get()).docs.map(d => ({ ...copy(d.data()), id: d.id })));" if app == 'cina' else "lists = (await db.collection('lists').get()).docs.map(d => ({ ...copy(d.data()), id: d.id })).sort((x, y) => listName(x).localeCompare(listName(y), 'sk', { numeric: true }) || (y.validFrom || '').localeCompare(x.validFrom || ''));").replace('SKODA', '' if app == 'cina' else ', skoda: { geometry, parseList, parseTech, build }'), app)
    s = swap(s, 'bindCheckLine();', 'bindCheckLine(); aktNapoj(AKT);', app)
    s = swap(s, '<div id="prog" aria-live="polite"></div>', '<div id="prog" aria-live="polite"></div>' if app == 'skoda' else '${aktPanel()}<div id="prog" aria-live="polite"></div>', app)
    if app == 'skoda':
        s = swap(s, '<h1>Cenníky</h1>', '<h1>Cenníky</h1>${aktPanel()}', app)
        s = swap(s, '<label class="btn main">Nahrať cenník', '<label class="btn">Nahrať cenník', app)
        s = swap(s, 'const prev = !edit && l.replaces', 'const prev = !edit && !draft.auto && l.replaces', app)
    s = swap(s, 'await store(copy(l)); ' + ('draft = null' if app == 'cina' else 'const prev'), 'if (draft.auto) Object.assign(l, await draft.auto(copy(l))); else await store(copy(l)); ' + ('draft = null' if app == 'cina' else 'const prev'), app)
    s = swap(s, "<div class=\"${doc ? 'two' : ''} review\">", "${aktUpozornenia(draft)}<div class=\"${doc ? 'two' : ''} review\">", app)
    if 'claude.ai' in s: sys.exit(app + ': v texte ostalo claude.ai')
    (out / 'app.js').write_text(s)
    u = (out / 'updates.js').read_text(); (out / 'updates.js').write_text(swap(u, "'cenniky-videne'", f"'cenniky-videne-{app}'", app))
    h = (out / 'index.html').read_text()
    h = swap(h, '<html lang="sk">', f'<html lang="sk" data-app="{app}">', app)
    h = swap(h, '>Predajca</a>', '>Predajcovia</a>', app)
    h = re.sub(r'<meta name="claude:search"[^>]*>\n?', '', h)
    h = swap(h, '<link rel="stylesheet" href="app.css">', """<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self' https://*.supabase.co WEBY blob: data:; img-src 'self' blob: data:; font-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'">
<link rel="stylesheet" href="app.css"><link rel="stylesheet" href="../spolocne/web.css">""".replace(' WEBY', ' https://webapps.skoda-auto.sk' if app == 'skoda' else ''), app)
    h = swap(h, '<script src="lib/jspdf.umd.min.js">', '<script src="../config.js"></script><script src="../spolocne/supabase-2.119.2.js"></script><script src="../spolocne/predajcovia.js"></script><script src="../spolocne/web.js"></script>\n<script src="lib/jspdf.umd.min.js">', app)
    (out / 'index.html').write_text(h)

def cenniky(app, files, imgs):
    o = {'lists': [], 'settings': {}, 'updates': [], 'check': None}
    for f in files:
        for line in open(f, encoding='utf-8'):
            if not line.startswith('{'): continue
            r = json.loads(line); d = r.get('data'); i = r.get('id')
            if not isinstance(d, dict): sys.exit(f'{f}: dokument {i} nemá údaje')
            if 'customer' in d: sys.exit('Toto je export ponúk. Údaje zákazníkov do repozitára nepatria.')
            if i == 'main': o['settings'] = {k: d[k] for k in ('name', 'logo', 'days') if d.get(k)}
            elif i == 'check': o['check'] = d
            elif 'trims' in d: d.pop('pdf', None); o['lists'].append({'id': i, **d})
            elif 'items' in d or 'unchecked' in d: o['updates'].append({'id': i, **d})
            else: sys.exit(f'{f}: neznámy dokument {i}')
    if not o['lists']: sys.exit('v exporte nie je žiadny cenník')
    o['lists'].sort(key=lambda l: l['id']); need = set(); out = ROOT / app
    for l in o['lists']: need |= set(l.get('photos') or []) | {c['photo'] for c in l['colors'] if c.get('photo')}
    miss = []
    for p in sorted(need):
        dst = out / (p if p.startswith('farby/') else f'fotky/{p}.jpg')
        if dst.exists(): continue
        src = Path(imgs or '/nic') / f'{p}.jpg'
        if src.exists(): dst.parent.mkdir(exist_ok=True); shutil.copyfile(src, dst)
        else: miss.append(p)
    (out / 'cenniky.json').write_text(json.dumps(o, ensure_ascii=False, separators=(',', ':')))
    print(app, len(o['lists']), 'cenníkov,', len(need), 'obrázkov'); 
    if miss: sys.exit('CHÝBAJÚ obrázky (stiahni cez read_asset): ' + ' '.join(miss))

a = sys.argv[1:]
if a[:1] == ['kod'] and len(a) == 3: kod('cina', a[1]); kod('skoda', a[2])
elif a[:1] == ['cenniky'] and len(a) > 2:
    im = a[a.index('--obrazky') + 1] if '--obrazky' in a else None
    cenniky(a[1], a[2:a.index('--obrazky')] if im else a[2:], im)
else: sys.exit(__doc__)
