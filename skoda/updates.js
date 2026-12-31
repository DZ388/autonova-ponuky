// Okno s aktualizovanými cenníkmi. Zapisuje ich týždenná kontrola do updates/<dátum>, stav poslednej kontroly do settings/check.
// Bez závislostí, dá sa skopírovať do inej appky (štýly: koniec app.css od „dialog.upd“).
const eur = c => (c / 100).toLocaleString('sk-SK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '\u00a0€';
const skDate = iso => iso ? iso.split('-').reverse().map(Number).join('.\u00a0') : '';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const KEY = 'cenniky-videne-skoda';
const day = iso => { const d = new Date(iso), p = n => String(n).padStart(2, '0'); return isNaN(d) ? '' : skDate(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`); };
let updates = [], check = null, db = null, seenDoc = null;

/** Načíta oznámenia. Chyba tu nesmie zhodiť appku. */
export async function loadUpdates(database, user) {
  db = database; if (!db) return;
  try {
    const [u, c] = await Promise.all([db.collection('updates').get(), db.doc('settings/check').get()]);
    updates = u.docs.map(d => ({ ...d.data(), id: d.id })).filter(x => x.at && (x.items?.length || x.unchecked?.length)).sort((a, b) => b.at.localeCompare(a.at));
    check = c.exists ? c.data() : null;
  } catch (e) { console.warn('oznámenia', e); return; }
  try { const id = await user?.id(); if (id) seenDoc = db.doc(`data/users/${id}/state/updates`); } catch { }
}
async function seenAt() {
  let a = ''; try { a = localStorage.getItem(KEY) || ''; } catch { }
  if (seenDoc) try { const s = await seenDoc.get(); if (s.exists && s.data().seen > a) a = s.data().seen; } catch (e) { console.warn(e); }
  return a;
}
function markSeen(at) {
  try { localStorage.setItem(KEY, at); } catch { }
  seenDoc?.set({ seen: at }).catch(e => console.warn(e));
}
const HEAD = { updated: 'Aktualizované cenníky', new: 'Nové modely', expired: 'Skončila platnosť, nový cenník zatiaľ nie je', missing: 'Cenník zmizol z webu' };
const money = c => c == null ? 'neuvedené' : eur(c);
function item(x) {
  const when = x.validFrom ? `platí od ${skDate(x.validFrom)}${x.validTo ? ` do ${skDate(x.validTo)}` : ''}` : x.validTo ? `platil do ${skDate(x.validTo)}` : '';
  const ch = (x.changes || []).map(c => `<li><span>${esc(c.l)}</span><span>${c.from === undefined ? '' : `<s>${esc(money(c.from))}</s> `}<b>${esc(money(c.to))}</b></span></li>`).join('');
  return `<div class="u"><strong>${esc(x.name)}</strong>${when ? ` <small>${esc(when)}</small>` : ''}${ch ? `<ul>${ch}</ul>` : ''}${x.note ? `<p class="hint">${esc(x.note)}</p>` : ''}</div>`;
}
function show(list) {
  document.querySelector('dialog.upd')?.remove();
  const d = document.createElement('dialog'); d.className = 'upd'; d.setAttribute('aria-labelledby', 'updh');
  const multi = list.length > 1, title = list.some(u => u.items?.some(x => x.type === 'updated' || x.type === 'new')) ? 'Cenníky boli aktualizované' : 'Kontrola cenníkov';
  d.innerHTML = `<h2 id="updh">${title}</h2><div class="ub">${list.map(u => `${multi ? `<h3 class="ud">Kontrola ${esc(day(u.at))}</h3>` : `<p class="mut">Kontrola ${esc(day(u.at))}</p>`}${Object.keys(HEAD).map(t => { const a = (u.items || []).filter(x => x.type === t); return a.length ? `<h3>${HEAD[t]}</h3>${a.map(item).join('')}` : ''; }).join('')}${u.unchecked?.length ? `<p class="note">Nepodarilo sa skontrolovať: ${esc(u.unchecked.join(', '))}.</p>` : ''}`).join('')}</div>
  <p class="hint">Staré cenníky ostávajú v časti Cenníky, kým ich nevymažeš.</p><div class="bar"><button class="main" data-ok autofocus>Rozumiem</button><button data-go>Pozrieť cenníky</button></div>`;
  d.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; d.close(); if ('go' in b.dataset) location.hash = '#cenniky'; });
  d.addEventListener('close', () => { markSeen(updates[0].at); d.remove(); });
  document.body.append(d); d.showModal(); d.querySelector('.ub').scrollTop = 0;
}
/** Po štarte ukáže všetko, čo tento používateľ ešte nevidel. */
export async function popup() { if (!updates.length) return; const s = await seenAt(), a = updates.filter(u => u.at > s); if (a.length) show(a); }
/** Riadok do časti Cenníky. */
export const checkLine = () => check || updates.length ? `<p class="mut">${check ? `Posledná kontrola webov: ${esc(day(check.at))}.${check.unchecked?.length ? ` Nepodarilo sa skontrolovať: ${esc(check.unchecked.join(', '))}.` : ''} ` : ''}${updates.length ? '<button type="button" class="link" id="lastupd">Posledné zmeny</button>' : ''}</p>` : '';
export const bindCheckLine = () => { const b = document.querySelector('#lastupd'); if (b) b.onclick = () => show(updates.slice(0, 1)); };
