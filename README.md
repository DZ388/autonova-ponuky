# Cenové ponuky Autonova – webová verzia na test

Dve oddelené appky: `cina/` (Dongfeng, Forthing, Hongqi) a `skoda/`. Stránku drží GitHub Pages, prihlásenie a spoločné ponuky Supabase.

## Kto čo môže
- **Predajca** vidí všetky ponuky svojej appky, mení a maže len vlastné. Kolegovu ponuku použije ako vzor, uloží sa s novým číslom. Cenníky len číta.
- **Správca** mení a maže všetko, upravuje cenníky, názov firmy, logo a platnosť ponuky.
- Bez prihlásenia a zaradenia do appky databáza nevydá nič. Samotné stránky, fotky a cenníky sú verejné súbory, tak ako na weboch importérov.

## Spustenie
1. Na [supabase.com](https://supabase.com/dashboard) **New project**, názov `autonova-ponuky`, región **Frankfurt**. Nový projekt, nie ten od Poličky.
2. **SQL Editor → New query**: vlož celý `supabase.sql` a daj **Run**.
3. **Authentication → Sign In / Providers**: vypni **Allow new users to sign up** a ulož.
4. **Project Settings → API Keys**: adresu projektu a verejný kľúč (publishable alebo anon) daj do `config.js`. Tajný kľúč (secret, service_role) nikam nedávaj.
5. Repozitár: **Settings → General → Danger Zone → Change visibility → Public**, potom **Settings → Pages → Deploy from a branch → main, / (root)**.

## Pridať človeka
1. **Authentication → Users → Add user → Create new user**: e-mail, prvé heslo, zaškrtni **Auto Confirm User**. Predajca si ho v appke zmení.
2. **SQL Editor** (rola `spravca` alebo `predajca`, appky `{cina}`, `{skoda}` alebo `{cina,skoda}`):
   ```sql
   select ponuky.pridaj('meno@firma.sk', 'Meno Priezvisko', 'predajca', '{cina}');
   ```
Odobrať prístup: v **Authentication → Users** účet zmaž. Jeho ponuky ostanú, meniť ich bude môcť správca. Zabudnuté heslo: `update auth.users set encrypted_password = extensions.crypt('NoveHeslo', extensions.gen_salt('bf')) where email = 'meno@firma.sk';`

## Na čo myslieť
- Bezplatný Supabase projekt sa po týždni bez používania uspí, zobudí ho tlačidlo **Resume project**. Automatické zálohy nemá.
- Kým firma nemá doriešené spracovanie osobných údajov, používajte pri teste vymyslených zákazníkov.

## Aktualizácia
Zdrojom sú appky v Claude, priečinky `cina/` a `skoda/` sa vyrábajú skriptom, ručne ich nemeň:
- kód: `python3 -I nastroje/postav.py kod ZDROJ_CINA ZDROJ_SKODA`
- cenníky: `python3 -I nastroje/postav.py cenniky cina|skoda EXPORTY... --obrazky PRIECINOK`, potom commit do `main`. Stránka sa obnoví do pár minút.
- Zmeny správcu v databáze majú prednosť pred súborom `cenniky.json`.

## Presun na firemný server
Stránky sú obyčajné súbory pre ľubovoľný webový server. Databázová časť je štandardný PostgreSQL; buď sa vo firme spustí Supabase (dá sa prevádzkovať aj vlastný), alebo sa vymení jediný súbor `spolocne/web.js`.
