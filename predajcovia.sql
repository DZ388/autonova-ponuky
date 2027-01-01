-- Zoznam predajcov. Spusti v Supabase po supabase.sql: SQL Editor → New query → Run. Dá sa spustiť aj opakovane.

create table if not exists public.predajcovia (
  id       uuid primary key default gen_random_uuid(),
  app      text not null check (app in ('cina', 'skoda')),
  meno     text not null check (length(trim(meno)) between 1 and 120),
  telefon  text not null default '' check (length(telefon) <= 60),
  email    text not null default '' check (length(email) <= 200),
  aktivny  boolean not null default true,                         -- false = neponúka sa pri tvorbe ponuky
  user_id  uuid references auth.users (id) on delete set null,     -- prihlasovací účet, ak ho má
  unique (app, user_id)
);

alter table public.clenovia add column if not exists spolocny boolean not null default false;

-- Kto má vlastný účet, je v zozname predajcov každej svojej appky.
create or replace function ponuky.clen_do_zoznamu() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a text; e text;
begin
  if new.spolocny then return new; end if;
  select u.email into e from auth.users u where u.id = new.user_id;
  foreach a in array new.appky loop
    if exists (select 1 from public.predajcovia p where p.app = a and p.user_id = new.user_id) then continue; end if;
    update public.predajcovia set user_id = new.user_id where id = (
      select p.id from public.predajcovia p where p.app = a and p.user_id is null and lower(p.email) = lower(e) limit 1);
    if not found then
      insert into public.predajcovia (app, meno, telefon, email, user_id)
        values (a, coalesce(nullif(trim(new.osoba), ''), new.meno), case when new.kontakt like '%@%' then '' else left(new.kontakt, 60) end, coalesce(e, ''), new.user_id);
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists do_zoznamu on public.clenovia;
create trigger do_zoznamu after insert or update of appky on public.clenovia for each row execute function ponuky.clen_do_zoznamu();
update public.clenovia set appky = appky;                          -- doplní už existujúce účty

create or replace function ponuky.je_predajca(a text, p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.predajcovia x where x.app = a and x.id::text = p and x.user_id = (select auth.uid()))
$$;

alter table public.predajcovia enable row level security;
revoke all on public.predajcovia from anon, authenticated;
grant select, delete on public.predajcovia to authenticated;
grant insert (app, meno, telefon, email), update (meno, telefon, email, aktivny) on public.predajcovia to authenticated;

drop policy if exists pr_citat on public.predajcovia;
create policy pr_citat on public.predajcovia for select to authenticated using (ponuky.je_clen(app));
drop policy if exists pr_pridat on public.predajcovia;
create policy pr_pridat on public.predajcovia for insert to authenticated with check (ponuky.je_clen(app));  -- pridať môže každý prihlásený, aj demo účet
drop policy if exists pr_menit on public.predajcovia;
create policy pr_menit on public.predajcovia for update to authenticated
  using (ponuky.je_spravca(app) or (ponuky.je_clen(app) and user_id = (select auth.uid())))
  with check (ponuky.je_spravca(app) or (ponuky.je_clen(app) and user_id = (select auth.uid())));
drop policy if exists pr_mazat on public.predajcovia;              -- kto má účet, sa nemaže, len skryje
create policy pr_mazat on public.predajcovia for delete to authenticated using (ponuky.je_spravca(app) and user_id is null);

-- Ponuku mení a maže ten, kto ju vytvoril, aj predajca, na ktorého je napísaná.
drop policy if exists dok_menit on public.dokumenty;
create policy dok_menit on public.dokumenty for update to authenticated
  using (ponuky.je_spravca(app) or (ponuky.je_clen(app) and kolekcia = 'quotes' and (autor = (select auth.uid()) or ponuky.je_predajca(app, data ->> 'predajca'))))
  with check (ponuky.je_spravca(app) or (ponuky.je_clen(app) and kolekcia = 'quotes'));
drop policy if exists dok_mazat on public.dokumenty;
create policy dok_mazat on public.dokumenty for delete to authenticated
  using (ponuky.je_spravca(app) or (ponuky.je_clen(app) and kolekcia = 'quotes' and (autor = (select auth.uid()) or ponuky.je_predajca(app, data ->> 'predajca'))));

-- Spoločný účet pre viacerých ľudí (demo): nie je v zozname predajcov a nedá sa mu z appky zmeniť heslo ani e-mail.
create or replace function ponuky.zamkni_spolocny() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.clenovia c where c.user_id = old.id and c.spolocny) then
    raise exception 'Spoločný účet: heslo a e-mail sa nemenia.';
  end if;
  return new;
end $$;
create or replace trigger zamkni_spolocny before update on auth.users for each row
  when (old.encrypted_password is distinct from new.encrypted_password or old.email is distinct from new.email)
  execute function ponuky.zamkni_spolocny();

create or replace function ponuky.spolocny_ucet(email_ text, meno_ text) returns text
language plpgsql set search_path = '' as $$
declare v text; u uuid;
begin
  v := ponuky.pridaj(email_, meno_, 'predajca', '{cina,skoda}');
  select id into u from auth.users where lower(email) = lower(trim(email_));
  if u is null then return v; end if;
  update public.clenovia set spolocny = true where user_id = u;
  delete from public.predajcovia where user_id = u;
  return v || ', spoločný účet so zamknutým heslom';
end $$;

revoke all on function ponuky.clen_do_zoznamu(), ponuky.zamkni_spolocny(), ponuky.spolocny_ucet(text, text), ponuky.je_predajca(text, text) from public, anon, authenticated;
grant execute on function ponuky.je_predajca(text, text) to authenticated;
notify pgrst, 'reload schema';

-- Demo účet na testovanie. Najprv ho vytvor v Authentication → Users → Add user (Auto Confirm User).
select ponuky.spolocny_ucet('demo@autonova.sk', 'Demo');
