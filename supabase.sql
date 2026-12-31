-- Databáza pre appky na cenové ponuky. Vlož celé do Supabase: SQL Editor → New query → Run.
-- Dá sa spustiť aj opakovane, údaje ostanú.
-- Bez riadku v tabuľke clenovia sa prihlásený človek nedostane k ničomu.

create schema if not exists ponuky;                 -- pomocné funkcie, cez internet sa volať nedajú
revoke all on schema ponuky from public;
grant usage on schema ponuky to authenticated;

create table if not exists public.clenovia (
  user_id uuid primary key references auth.users (id) on delete cascade,
  meno    text not null,
  rola    text not null default 'predajca' check (rola in ('spravca', 'predajca')),
  appky   text[] not null default '{}' check (appky <@ array['cina', 'skoda']),
  osoba   text not null default '',                 -- kontaktná osoba na ponuke
  kontakt text not null default ''
);

create table if not exists public.dokumenty (
  app        text not null check (app in ('cina', 'skoda')),
  kolekcia   text not null check (kolekcia in ('lists', 'quotes', 'settings')),
  id         text not null check (length(id) between 1 and 200),
  data       jsonb not null check (pg_column_size(data) < 2000000),
  autor      uuid references auth.users (id) on delete set null,
  autor_meno text not null default '',
  zmenene    timestamptz not null default now(),
  primary key (app, kolekcia, id)
);

create table if not exists public.cisla (
  app text not null, rok int not null, posledne int not null, primary key (app, rok)
);

create or replace function ponuky.je_clen(a text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.clenovia c where c.user_id = (select auth.uid()) and a = any (c.appky))
$$;
create or replace function ponuky.je_spravca(a text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.clenovia c where c.user_id = (select auth.uid()) and a = any (c.appky) and c.rola = 'spravca')
$$;

-- Autora doplní databáza, z prehliadača sa nedá podvrhnúť ani zmeniť.
create or replace function ponuky.podpis() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.autor := auth.uid();
    new.autor_meno := coalesce((select c.meno from public.clenovia c where c.user_id = auth.uid()), '');
  else
    -- zmazanie účtu smie autora vynulovať, inak sa nemení
    if new.autor is not null then new.autor := old.autor; end if;
    new.autor_meno := old.autor_meno;
    new.app := old.app; new.kolekcia := old.kolekcia; new.id := old.id;
  end if;
  new.zmenene := now();
  return new;
end $$;
drop trigger if exists podpis on public.dokumenty;
create trigger podpis before insert or update on public.dokumenty for each row execute function ponuky.podpis();

-- Číslo ponuky prideľuje databáza, aby dvaja predajcovia nedostali rovnaké.
create or replace function public.daj_cislo(a text, r int) returns text
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not ponuky.je_clen(a) or r not between 2020 and 2100 then
    raise exception 'bez prístupu' using errcode = '42501';
  end if;
  insert into public.cisla as c (app, rok, posledne) values (a, r, 1)
    on conflict (app, rok) do update set posledne = c.posledne + 1
    returning posledne into n;
  return 'CP-' || r || '-' || case when n < 10000 then lpad(n::text, 4, '0') else n::text end;
end $$;

alter table public.clenovia  enable row level security;
alter table public.dokumenty enable row level security;
alter table public.cisla     enable row level security;   -- bez pravidiel: dostupné len cez daj_cislo

revoke all on public.clenovia, public.dokumenty, public.cisla from anon, authenticated;
grant select on public.clenovia to authenticated;
grant update (osoba, kontakt) on public.clenovia to authenticated;
grant select, insert, update, delete on public.dokumenty to authenticated;

drop policy if exists clen_seba on public.clenovia;
create policy clen_seba on public.clenovia for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists clen_kontakt on public.clenovia;
create policy clen_kontakt on public.clenovia for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Čítať môže každý člen appky, teda aj ponuky kolegov. Meniť a mazať len svoje ponuky, správca všetko.
drop policy if exists dok_citat on public.dokumenty;
create policy dok_citat on public.dokumenty for select to authenticated using (ponuky.je_clen(app));
drop policy if exists dok_pridat on public.dokumenty;
create policy dok_pridat on public.dokumenty for insert to authenticated
  with check (ponuky.je_spravca(app) or (ponuky.je_clen(app) and kolekcia = 'quotes' and autor = (select auth.uid())));
drop policy if exists dok_menit on public.dokumenty;
create policy dok_menit on public.dokumenty for update to authenticated
  using (ponuky.je_spravca(app) or (ponuky.je_clen(app) and kolekcia = 'quotes' and autor = (select auth.uid())))
  with check (ponuky.je_spravca(app) or (ponuky.je_clen(app) and kolekcia = 'quotes' and autor = (select auth.uid())));
drop policy if exists dok_mazat on public.dokumenty;
create policy dok_mazat on public.dokumenty for delete to authenticated
  using (ponuky.je_spravca(app) or (ponuky.je_clen(app) and kolekcia = 'quotes' and autor = (select auth.uid())));

revoke all on function public.daj_cislo(text, int) from public, anon;
grant execute on function public.daj_cislo(text, int) to authenticated;
revoke all on all functions in schema ponuky from public, anon, authenticated;
grant execute on function ponuky.je_clen(text), ponuky.je_spravca(text) to authenticated;

-- Obrázky, ktoré správca pridá v appke. Súkromné úložisko.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('ponuky-obrazky', 'ponuky-obrazky', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists ponuky_obr_citat on storage.objects;
create policy ponuky_obr_citat on storage.objects for select to authenticated
  using (bucket_id = 'ponuky-obrazky' and ponuky.je_clen((storage.foldername(name))[1]));
drop policy if exists ponuky_obr_pridat on storage.objects;
create policy ponuky_obr_pridat on storage.objects for insert to authenticated
  with check (bucket_id = 'ponuky-obrazky' and ponuky.je_spravca((storage.foldername(name))[1]));

-- Správa ľudí, spúšťa sa len tu v SQL Editore (návod v README.md).
create or replace function ponuky.pridaj(email_ text, meno_ text, rola_ text, appky_ text[]) returns text
language plpgsql set search_path = '' as $$
declare u uuid;
begin
  select id into u from auth.users where lower(email) = lower(trim(email_));
  if u is null then return 'Účet ' || email_ || ' neexistuje. Najprv ho vytvor v Authentication → Users → Add user.'; end if;
  insert into public.clenovia (user_id, meno, rola, appky, osoba, kontakt) values (u, meno_, rola_, appky_, meno_, trim(email_))
    on conflict (user_id) do update set meno = excluded.meno, rola = excluded.rola, appky = excluded.appky;
  return meno_ || ': ' || rola_ || ', ' || array_to_string(appky_, ' + ');
end $$;
revoke all on function ponuky.pridaj(text, text, text, text[]) from public, anon, authenticated;
