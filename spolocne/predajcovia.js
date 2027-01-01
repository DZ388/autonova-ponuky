// Stránka Predajcovia: zoznam ľudí do ponúk, ich kontakty. Dáta dodáva web.js.
window.PREDAJCOVIA = api => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const text = x => {
    const kod = x?.cause?.code;
    if (x?.code === 'bez-zoznamu' || ['PGRST205', '42P01'].includes(kod)) return 'Zoznam predajcov ešte nie je zapnutý v databáze. Správca musí v Supabase spustiť súbor predajcovia.sql.';
    if (kod === '42501') return 'Databáza ti to nedovolila. Správca musí v Supabase spustiť najnovší súbor predajcovia.sql.';
    return navigator.onLine === false || /fetch|network/i.test(x?.message) ? 'Nepodarilo sa to uložiť. Skontroluj internet a skús to znova.' : 'Databáza to neuložila. Skús to znova, a ak to nepomôže, napíš správcovi.';
  };
  function okno(html) {
    const d = document.createElement('dialog'); d.className = 'heslo'; d.innerHTML = html; d.setAttribute('aria-labelledby', 'okn'); d.addEventListener('close', () => d.remove());
    d.addEventListener('click', e => { if (e.target.closest('[data-zavri]')) d.close(); }); document.body.append(d); d.showModal(); return d;
  }
  return (box, notice) => {
    const spravca = api.spravca();
    const kresli = () => {
      if (!box.isConnected) return;
      box.innerHTML = `<p>${spravca ? 'Predajcu vyberieš pri tvorbe ponuky a jeho kontakt sa vypíše v PDF. Už uložené ponuky sa zmenou kontaktu nezmenia.' : 'Predajcu vyberieš pri tvorbe ponuky a jeho kontakt sa vypíše v PDF. Predajcu môže pridať každý, upraviť alebo vymazať ho môže správca.'}</p>
      <div class="bar"><button class="main" data-pridaj>Pridať predajcu</button></div>${api.zoznam().map(p => {
        const ja = p.user_id === api.ja(), moze = spravca || ja;
        return `<div class="item" data-id="${esc(p.id)}"><div><strong>${esc(p.meno)}</strong>${ja ? ' <small>(ty)</small>' : ''}<br><small>${esc([p.telefon, p.email].filter(Boolean).join(' · ') || 'Bez kontaktu')}${spravca ? ` · ${p.user_id ? 'má vlastné prihlásenie' : 'bez vlastného prihlásenia'}` : ''}${p.aktivny ? '' : ' · nezobrazuje sa pri ponuke'}</small></div>${moze ? '<button data-uprav>Upraviť</button>' : ''}${spravca && !ja ? `${p.user_id ? '' : '<button class="x" data-zmaz>Vymazať</button>'}` : ''}</div>`;
      }).join('')}`;
    };
    const formular = p => {
      const d = okno(`<form><h2 id="okn">${p ? 'Upraviť predajcu' : 'Pridať predajcu'}</h2><label>Meno a priezvisko<input name="meno" required maxlength="120" autocomplete="off" value="${esc(p?.meno)}"></label><label>Telefón<input name="telefon" type="tel" maxlength="60" autocomplete="off" value="${esc(p?.telefon)}"></label><label>E-mail<input name="email" type="email" maxlength="200" autocomplete="off" value="${esc(p?.email)}"></label>${p?.user_id ? '<p class="hint" style="margin:-8px 0 14px">Zmena e-mailu platí len pre ponuky, prihlasovací e-mail ostáva.</p>' : ''}
      ${p ? spravca ? `<label class="volba"><input type="checkbox" name="aktivny"${p.aktivny ? ' checked' : ''}> Ponúkať pri tvorbe ponuky</label>` : '' : ''}<p class="bad" role="alert"></p><div class="bar"><button class="main">Uložiť</button><button type="button" data-zavri>Zrušiť</button></div></form>`);
      const f = d.querySelector('form'), zle = f.querySelector('.bad'), b = f.querySelector('.main');
      f.onsubmit = async e => {
        e.preventDefault(); const n = { meno: f.meno.value.trim(), telefon: f.telefon.value.trim(), email: f.email.value.trim() };
        if (!n.meno) { zle.textContent = 'Napíš meno.'; return; }
        if (f.elements.aktivny) n.aktivny = f.elements.aktivny.checked; b.disabled = true; zle.textContent = '';
        try { await api.uloz(p?.id, n); } catch (x) { console.error(x); zle.textContent = text(x); b.disabled = false; return; }
        d.close(); kresli(); notice(p ? 'Údaje predajcu sú uložené.' : `${n.meno} je v zozname predajcov.`);
      };
    };
    box.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return; if ('pridaj' in b.dataset) return formular();
      const p = api.zoznam().find(x => x.id === b.closest('[data-id]').dataset.id);
      if ('uprav' in b.dataset) return formular(p);
      if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Naozaj vymazať?'; return; }
      b.disabled = true;
      try { await api.zmaz(p); notice(`${p.meno} je vymazaný zo zoznamu. Uložené ponuky ostali.`); } catch (x) { console.error(x); notice(text(x), true); }
      kresli();
    };
    kresli(); api.nacitaj().then(kresli, console.warn);
  };
};
