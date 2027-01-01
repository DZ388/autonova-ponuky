// Prostredie appky mimo Claude: prihlásenie, spoločná databáza, obrázky a sťahovanie.
// Appka volá window.claude.use('db' | 'assets' | 'downloads'); pri presune na firemný server stačí vymeniť tento súbor.
(() => {
  const APP = document.documentElement.dataset.app, CFG = window.PONUKY_CONFIG || {}, main = document.querySelector('#main');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const copy = o => JSON.parse(JSON.stringify(o));
  const BUCKET = 'ponuky-obrazky', LOGO = '@logo';
  let sb = null, user = null, ja = null, zaklad = { lists: [], settings: {}, updates: [], check: null }, logo = '';
  const obrazky = new Map(); let ludia = [], maZoznam = true;
  const must = r => { if (r.error) throw Object.assign(new Error(r.error.message), { code: 'db', cause: r.error }); return r.data; };
  const T = () => sb.from('dokumenty'), kde = (q, k, id) => { q = q.eq('app', APP).eq('kolekcia', k); return id == null ? q : q.eq('id', id); };
  const snap = (id, d) => ({ id, exists: d != null, data: () => d });

  async function vsetko(k) {
    const out = [];
    for (let i = 0; ; i += 500) { const a = must(await kde(T().select('id,data,autor,autor_meno'), k).order('id').range(i, i + 499)); out.push(...a); if (a.length < 500) return out; }
  }
  /** Predajcovia appky. Kým v databáze tabuľka nie je (nespustené predajcovia.sql), ostáva len prihlásený človek. */
  async function nacitajLudi() {
    const r = await sb.from('predajcovia').select('id,meno,telefon,email,aktivny,user_id').eq('app', APP);
    if (r.error && ['PGRST205', '42P01'].includes(r.error.code)) { maZoznam = false; ludia = [{ id: '', meno: ja.osoba || ja.meno, telefon: '', email: ja.kontakt, aktivny: true, user_id: user.id }]; return; }
    maZoznam = true; ludia = must(r).sort((a, b) => a.meno.localeCompare(b.meno, 'sk'));
  }
  const mojPredajca = () => ludia.find(p => p.user_id === user.id);
  const zapamatany = () => { try { return localStorage.getItem('predajca-' + APP) || ''; } catch { return ''; } };
  /** Predajca na ponuke: vybraný, inak prihlásený. Spoločný účet svojho predajcu nemá, dostane toho, kto sa v tomto prehliadači vybral naposledy, alebo nikoho. */
  const predajca = id => { const p = ludia.find(p => p.id === id) || (mojPredajca()?.aktivny ? mojPredajca() : ludia.find(p => p.aktivny && p.id === zapamatany())); return p ? { ...p, kontakt: [p.telefon, p.email].filter(Boolean).join('\n') } : { id: '', meno: '', kontakt: '' }; };
  const ucty = {
    spravca: () => ja.rola === 'spravca', ja: () => user.id, zoznam: () => ludia, nacitaj: nacitajLudi,
    uloz: async (id, n) => {
      if (!maZoznam) { await nacitajLudi(); if (!maZoznam) throw Object.assign(new Error('V databáze chýba tabuľka predajcovia, spusti predajcovia.sql'), { code: 'bez-zoznamu' }); if (id === '') id = mojPredajca()?.id; }
      const q = sb.from('predajcovia'), r = must(await (id ? q.update(n).eq('id', id) : q.insert({ app: APP, ...n })).select('id')); if (!r.length) throw new Error('nezmenené');
      await nacitajLudi();
    },
    zmaz: async p => { if (!must(await sb.from('predajcovia').delete().eq('id', p.id).select('id')).length) throw new Error('nezmazané'); await nacitajLudi(); }
  };
  /** Obrázky zo súkromného úložiska stiahne vopred, appka potom pýta adresu synchrónne. */
  async function nacitajObrazky(rows) {
    const ids = new Set(JSON.stringify(rows).match(/ulozisko\/[a-z]+\/[0-9a-f-]+/g) || []);
    await Promise.all([...ids].filter(id => !obrazky.has(id)).map(async id => { const { data } = await sb.storage.from(BUCKET).download(id.slice(9)); if (data) obrazky.set(id, URL.createObjectURL(data)); }));
  }
  /** Cenník z tlačidla Aktualizovať cenníky nahrádza starší. Keď už ten istý alebo novší priniesla týždenná kontrola, má prednosť ona. */
  function nahrad(m, id, d) {
    for (let s = m.get(d.replaces), i = 0; s && i < 50; i++) {
      if (!s.replacedBy || !m.has(s.replacedBy)) { s.replacedBy = id; s.replacedFrom = d.platiOd || d.validFrom; return; }
      if (s.replacedBy === id) return; const n = m.get(s.replacedBy);
      if ((n.validFrom || '') >= (d.validFrom || '') && !(n.zdroj && (n.cas || '') < (d.cas || ''))) { d.replacedBy = s.replacedBy; d.replacedFrom = s.replacedFrom; return; }
      s = n;
    }
  }
  let zTlacidla = [];
  /** Cenníky = súbor cenniky.json z repozitára + zmeny správcu a cenníky z tlačidla v databáze. */
  async function cenniky() {
    const rows = await vsetko('lists'), m = new Map(zaklad.lists.map(({ id, ...d }) => [id, copy(d)])), gone = new Set();
    for (const r of rows) {
      const b = m.get(r.id);
      if (r.data.zmazane) { m.delete(r.id); gone.add(r.id); continue; }
      if (r.data.auto && b) continue;
      m.set(r.id, b?.replacedBy && !r.data.replacedBy ? { ...r.data, replacedBy: b.replacedBy, replacedFrom: b.replacedFrom } : r.data);
    }
    zTlacidla = [...m].filter(([, d]) => d.zdroj && d.replaces).sort(([, a], [, b]) => (a.cas || '').localeCompare(b.cas || ''));
    for (const [id, d] of zTlacidla) nahrad(m, id, d);
    for (const d of m.values()) if (gone.has(d.replacedBy) || d.replacedBy && !m.has(d.replacedBy)) { delete d.replacedBy; delete d.replacedFrom; }
    await nacitajObrazky(rows); return [...m].map(([id, d]) => snap(id, d));
  }
  async function ponuky() {
    const rows = await vsetko('quotes'); await nacitajObrazky(rows);
    return rows.map(r => snap(r.id, { ...r.data, dealer: { ...r.data.dealer, logo: r.data.dealer?.logo === LOGO ? logo : r.data.dealer?.logo || '' }, autor: r.autor_meno, moja: r.autor === user.id || (!!r.data.predajca && r.data.predajca === mojPredajca()?.id) }));
  }
  async function nastavenia() {
    const r = must(await kde(T().select('data'), 'settings', 'main').maybeSingle()), d = { ...zaklad.settings, ...r?.data };
    logo = d.logo || ''; return d;
  }
  const db = {
    collection: k => ({ get: async () => {
      if (k === 'updates') return { docs: [...zaklad.updates.map(({ id, ...d }) => snap(id, d)), ...zTlacidla.filter(([, d]) => d.cas).map(([id, d]) => snap('tlacidlo-' + id, { at: d.cas, items: [{ type: 'updated', listId: id, oldListId: d.replaces, name: `${d.brand} ${d.model}`, validFrom: d.validFrom, validTo: d.validTo, changes: d.zmeny || [], note: d.poznamka || '' }] }))] };
      if (k === 'quotes') await nastavenia();                              // logo do starších ponúk
      return { docs: k === 'lists' ? await cenniky() : await ponuky() };
    } }),
    doc: path => {
      const [k, id] = path.split('/');
      return {
        get: async () => snap(id, path === 'settings/main' ? await nastavenia() : path === 'settings/check' ? zaklad.check : null),
        set: async d => {
          d = copy(d);
          if (path === 'settings/main') {
            logo = d.logo || '';
          }
          if (k === 'lists') delete d.auto;
          if (k === 'quotes') { delete d.autor; delete d.moja; if (d.dealer?.logo && d.dealer.logo === logo) d.dealer.logo = LOGO; }
          must(await T().upsert({ app: APP, kolekcia: k, id, data: d }));
        },
        delete: async () => {
          if (k === 'lists' && zaklad.lists.some(l => l.id === id)) return void must(await T().upsert({ app: APP, kolekcia: k, id, data: { zmazane: true } }));
          if (!must(await kde(T().delete(), k, id).select('id')).length) throw Object.assign(new Error('nezmazané'), { code: 'db' });
        }
      };
    }
  };
  const assets = { upload: async blob => {
    if (!blob.type.startsWith('image/')) throw new Error('len obrázky');
    const p = `${APP}/${crypto.randomUUID()}`; must(await sb.storage.from(BUCKET).upload(p, blob, { contentType: blob.type }));
    const id = 'ulozisko/' + p; obrazky.set(id, URL.createObjectURL(blob)); return { id };
  } };
  const downloads = { save: async ({ filename, data }) => {
    const a = document.createElement('a'), url = URL.createObjectURL(data); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  } };

  /* ---------- Prihlásenie ---------- */
  const zmazStopy = () => { try { sessionStorage.removeItem('form-' + APP); } catch { } };
  async function odhlas() { zmazStopy(); try { await sb.auth.signOut({ scope: 'local' }); } catch { } location.hash = ''; location.reload(); }
  const chyba = e => e?.code === 'invalid_credentials' || /invalid login/i.test(e?.message) ? 'Nesprávny e-mail alebo heslo.' : e?.status === 429 ? 'Priveľa pokusov. Skús to o pár minút.' : 'Prihlásenie sa nepodarilo. Skontroluj internet a skús to znova.';
  function formular() {
    return new Promise(ok => {
      main.innerHTML = `<form class="vstup"><h1>Prihlásenie</h1><label>E-mail<input type="email" name="email" autocomplete="username" required></label><label>Heslo<input type="password" name="heslo" autocomplete="current-password" required></label><p class="bad" role="alert"></p><button class="main">Prihlásiť sa</button><p class="hint" style="margin-top:14px">Účet a zabudnuté heslo rieši správca appky.</p></form>`;
      const f = main.querySelector('form'), b = f.querySelector('button'); f.email.focus();
      f.onsubmit = async e => {
        e.preventDefault(); b.disabled = true; f.querySelector('.bad').textContent = '';
        const { data, error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.heslo.value });
        if (error) { b.disabled = false; f.querySelector('.bad').textContent = chyba(error); return; }
        main.innerHTML = '<p class="load">Načítavam cenníky…</p>'; ok(data.user);
      };
    });
  }
  function noveHeslo() {
    const d = document.createElement('dialog'); d.className = 'heslo'; d.setAttribute('aria-labelledby', 'nh');
    d.innerHTML = `<form><h2 id="nh">Zmeniť heslo</h2><label>Nové heslo, aspoň 10 znakov<input type="password" name="a" minlength="10" autocomplete="new-password" required></label><label>Nové heslo ešte raz<input type="password" name="b" autocomplete="new-password" required></label><p class="bad" role="alert"></p><div class="bar"><button class="main">Uložiť heslo</button><button type="button">Zrušiť</button></div></form>`;
    const f = d.querySelector('form'), p = f.querySelector('.bad'); f.querySelector('[type=button]').onclick = () => d.close(); d.onclose = () => d.remove();
    f.onsubmit = async e => {
      e.preventDefault(); if (f.a.value !== f.b.value) { p.textContent = 'Heslá sa nezhodujú.'; return; }
      const { error } = await sb.auth.updateUser({ password: f.a.value });
      if (error) { p.textContent = error.code === 'same_password' ? 'Toto heslo už používaš, zvoľ iné.' : error.code === 'weak_password' ? 'Heslo je príliš jednoduché.' : 'Heslo sa nepodarilo zmeniť. Odhlás sa, prihlás a skús to znova.'; return; }
      f.innerHTML = '<h2>Heslo je zmenené</h2><div class="bar"><button class="main" type="button">Zavrieť</button></div>'; f.querySelector('button').onclick = () => d.close();
    };
    document.body.append(d); d.showModal();
  }
  async function vstup() {
    if (!CFG.supabaseUrl || !CFG.supabaseKey) { main.innerHTML = '<p class="load">Appka ešte nie je pripojená k databáze. Doplň súbor config.js podľa README.md.</p>'; return new Promise(() => { }); }
    sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { storageKey: 'ponuky-' + APP, detectSessionInUrl: false } });
    user = (await sb.auth.getSession()).data.session?.user || await formular();
    for (; ;) try {
      ja = must(await sb.from('clenovia').select('*').eq('user_id', user.id).maybeSingle());
      const r = await fetch('cenniky.json', { cache: 'no-cache' }); if (!r.ok) throw new Error('cenniky.json ' + r.status); zaklad = await r.json(); if (ja) await nacitajLudi(); break;
    } catch (e) {
      console.error(e); if (!(await sb.auth.getSession()).data.session) { user = await formular(); continue; }
      main.innerHTML = '<p class="load">Údaje sa nepodarilo načítať. Skontroluj internet.</p><button class="main">Skúsiť znova</button>'; await new Promise(ok => main.querySelector('button').onclick = ok);
      main.innerHTML = '<p class="load">Načítavam cenníky…</p>';
    }
    const u = document.createElement('div'); u.className = 'ucet'; u.innerHTML = `<span>${esc(ja?.meno || user.email)}</span>${ja && !ja.spolocny ? '<button type="button" data-heslo>Zmeniť heslo</button>' : ''}<button type="button" data-von>Odhlásiť sa</button>`;
    u.onclick = e => { if (e.target.matches('[data-heslo]')) noveHeslo(); if (e.target.matches('[data-von]')) odhlas(); }; document.querySelector('header').append(u);
    if (!ja?.appky.includes(APP)) { main.innerHTML = '<h1>Bez prístupu</h1><p>Tvoj účet nemá prístup do tejto appky. Povie ti viac jej správca.</p>'; return new Promise(() => { }); }
    document.body.dataset.rola = ja.rola;
    sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') { zmazStopy(); location.reload(); } });
  }

  window.claude = {
    use: async n => ({ db, assets, downloads })[n] ?? null,
    hot: { ready: start => vstup().then(() => start()) },
    get rola() { return ja?.rola; }, get meno() { return ja?.meno || ''; }, predajca,
    /** Do výberu pri ponuke: viditeľní predajcovia a ten, kto je na ponuke už napísaný. */
    predajcovia: id => ludia.filter(p => p.aktivny || p.id === id), najdiPredajcu: meno => ludia.find(p => p.meno === meno)?.id || '',
    zapamatajPredajcu: id => { try { localStorage.setItem('predajca-' + APP, id); } catch { } },
    strankaPredajcov: window.PREDAJCOVIA(ucty),
    obrazok: id => /^(blob:|data:|farby\/)/.test(id) ? id : id.startsWith('ulozisko/') ? obrazky.get(id) || 'chyba' : `fotky/${encodeURIComponent(id)}.jpg`,
    /** Časť súboru alebo stránka z webu značky cez databázu (aktualizacia.sql). */
    stiahni: async (adresa, od, kolko) => {
      const r = await sb.rpc('stiahni_cennik', { adresa, od, ...(kolko ? { kolko } : {}) });
      if (r.error) throw Object.assign(new Error(r.error.message), { code: ['PGRST202', '42883', '42501'].includes(r.error.code) ? 'sql' : 'web' }); return r.data;
    },
    /** Cenník z tlačidla. Smie ho pridať každý prihlásený, prepísať ním nič nejde. Keď ho práve pridal kolega, netreba nič. */
    pridajCennik: async ({ id, ...d }) => {
      const r = await sb.from('dokumenty').insert({ app: APP, kolekcia: 'lists', id, data: { ...copy(d), auto: true, cas: new Date().toISOString() } });
      if (r.error && r.error.code !== '23505') throw Object.assign(new Error(r.error.message), { code: r.error.code === '42501' ? 'sql' : 'db' });
    },
    /** Nové číslo ponuky pre rok z predbežného čísla CP-RRRR-NNNN. */
    cislo: async no => must(await sb.rpc('daj_cislo', { a: APP, r: Number(no.split('-')[1]) }))
  };
})();
