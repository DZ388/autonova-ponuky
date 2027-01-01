# Cenové ponuky Autonova – webová verzia na test

Dve oddelené appky: `cina/` (Dongfeng, Forthing, Hongqi) a `skoda/`. Stránku drží GitHub Pages, prihlásenie a spoločné ponuky Supabase.

## Kto čo môže
- **Predajca** vidí všetky ponuky svojej appky, mení a maže len tie, ktoré vytvoril alebo je na nich uvedený ako predajca. Kolegovu ponuku použije ako vzor, uloží sa s novým číslom. Cenníky len číta.
- **Správca** mení a maže všetko, upravuje cenníky, názov firmy, logo a platnosť ponuky.
- Bez prihlásenia a zaradenia do appky databáza nevydá nič. Samotné stránky, fotky a cenníky sú verejné súbory, tak ako na weboch importérov.

## Spustenie
1. Na [supabase.com](https://supabase.com/dashboard) **New project**, názov `autonova-ponuky`, región **Frankfurt**. Nový projekt, nie ten od Poličky.
2. **SQL Editor → New query**: vlož celý `supabase.sql` a daj **Run**.
3. **Authentication → Sign In / Providers**: vypni **Allow new users to sign up** a ulož.
4. **Project Settings → API Keys**: adresu projektu a verejný kľúč (publishable alebo anon) daj do `config.js`. Tajný kľúč (secret, service_role) nikam nedávaj.
5. Repozitár musí byť verejný (GitHub Pages zadarmo inak nejde). **Settings → Pages → Deploy from a branch → main, / (root)**.

## Predajcovia a demo účet
1. **Authentication → Users → Add user → Create new user**: `demo@autonova.sk`, heslo, zaškrtni **Auto Confirm User**.
2. **SQL Editor → New query**: vlož celý `predajcovia.sql` a daj **Run**. Vypíše „Demo: predajca, cina + skoda, spoločný účet so zamknutým heslom“.
3. V appke: **Predajcovia → Pridať predajcu**. Pridať môže každý prihlásený, aj demo účet. Upravuje a maže správca. Pri ponuke sa potom vyberie, kto ju robí. Každá appka má vlastný zoznam.

Cez demo účet pracujú všetci ako jeden človek, takže si ponuky môžu navzájom meniť aj mazať. Heslo demo účtu sa zmeniť nedá, na zmenu ho treba na chvíľu odomknúť: `update public.clenovia set spolocny = false where meno = 'Demo';`, po zmene znova spusti posledný riadok `predajcovia.sql`.

## Tlačidlo Aktualizovať cenníky
**SQL Editor → New query**: vlož celý `aktualizacia.sql` a daj **Run**. Pri všetkých troch weboch má vypísať „ide“.

Je v časti Cenníky a môže ho stlačiť každý prihlásený. Cenníky Škoda číta prehliadač priamo z webu, ostatné značky stiahne databáza. Keď je v novom PDF jasné, čo sa zmenilo (ceny, akcie, príplatky, platnosť), cenník sa hneď uloží pre všetkých. Pri inej zmene sa otvorí na kontrolu vedľa PDF. Nový model čínskych značiek appka len ohlási, doplní ho týždenná kontrola. Starý cenník ostáva medzi neplatnými, zmazať ho môže správca. Ak ten istý alebo novší cenník prinesie týždenná kontrola, platí jej verzia.

## Pridať človeka s vlastným prihlásením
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
- zdroje pre tlačidlo, po každej zmene `cenniky.json`: `node nastroje/zdroje.mjs state.json PRIECINOK` (v priečinku `npm i pdfjs-dist@4`; `state.json` je stav týždennej kontroly).
- Zmeny správcu v databáze majú prednosť pred súborom `cenniky.json`.

## Presun na firemný server
Stránky sú obyčajné súbory pre ľubovoľný webový server. Databázová časť je štandardný PostgreSQL; buď sa vo firme spustí Supabase (dá sa prevádzkovať aj vlastný), alebo sa vymení jediný súbor `spolocne/web.js`.
