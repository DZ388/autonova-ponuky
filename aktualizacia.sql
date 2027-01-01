-- Tlačidlo „Aktualizovať cenníky“. Vlož celé do Supabase: SQL Editor → New query → Run.
-- Spúšťa sa po supabase.sql. Dá sa spustiť aj opakovane, údaje ostanú.

-- Weby Dongfeng, Forthing a Hongqi nedovolia prehliadaču čítať ich z inej stránky, preto cenník stiahne databáza.
create extension if not exists http with schema extensions;

-- od = null: celá stránka, inak časť súboru od daného bajtu, najviac 1 MB. Iné weby než tieto tri sa stiahnuť nedajú.
create or replace function ponuky.web(adresa text, od bigint, kolko int) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare r extensions.http_response; h jsonb; b bytea;
begin
  if adresa !~ '^https://(dfmotor\.sk|forthing-slovensko\.sk|www\.hongqi-slovensko\.sk)/[A-Za-z0-9%._~/?=&+,()-]*$' or od < 0 or kolko not between 1 and 1048576 then
    raise exception 'nepovolená adresa' using errcode = '22023';
  end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '7000');
  r := extensions.http(row('GET', adresa,
    array[extensions.http_header('User-Agent', 'Mozilla/5.0 (compatible; cenove-ponuky)')]
      || case when od is null then '{}'::extensions.http_header[] else array[extensions.http_header('Range', 'bytes=' || od || '-' || od + kolko - 1)] end,
    null, null)::extensions.http_request);
  perform extensions.http_reset_curlopt();
  select coalesce(jsonb_object_agg(lower(x.field), x.value), '{}') into h from unnest(r.headers) x where lower(x.field) in ('content-range', 'last-modified', 'content-type');
  b := extensions.text_to_bytea(r.content);
  if length(b) > 4000000 then raise exception 'príliš veľká odpoveď' using errcode = '22023'; end if;
  return jsonb_build_object('stav', r.status, 'hlavicky', h, 'data', replace(encode(b, 'base64'), e'\n', ''));
exception when others then
  perform extensions.http_reset_curlopt(); raise;
end $$;

create or replace function public.stiahni_cennik(adresa text, od bigint default null, kolko int default 1048576) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not ponuky.je_clen('cina') then raise exception 'bez prístupu' using errcode = '42501'; end if;
  return ponuky.web(adresa, od, kolko);
end $$;
revoke all on function ponuky.web(text, bigint, int) from public, anon, authenticated;
revoke all on function public.stiahni_cennik(text, bigint, int) from public, anon;
grant execute on function public.stiahni_cennik(text, bigint, int) to authenticated;

-- Cenník z tlačidla smie pridať každý prihlásený. Meniť a mazať cenníky môže ďalej len správca.
drop policy if exists dok_cennik_z_webu on public.dokumenty;
create policy dok_cennik_z_webu on public.dokumenty for insert to authenticated
  with check (ponuky.je_clen(app) and kolekcia = 'lists' and data ->> 'auto' = 'true' and data ? 'zdroj' and autor = (select auth.uid()));

notify pgrst, 'reload schema';

-- Skúška: pri všetkých troch weboch má byť „ide“.
create or replace function ponuky.skuska_webov() returns table (web text, vysledok text)
language plpgsql set search_path = '' as $$
declare r jsonb;
begin
  foreach web in array array['https://dfmotor.sk/modely/', 'https://forthing-slovensko.sk/modely/', 'https://www.hongqi-slovensko.sk/modely/'] loop
    for pokus in 1..3 loop
      begin r := ponuky.web(web, null, 1); vysledok := case when r ->> 'stav' = '200' then 'ide' else 'nejde, web odpovedal ' || (r ->> 'stav') end;
      exception when others then vysledok := 'nejde: ' || sqlerrm; end;
      exit when vysledok = 'ide';
    end loop;
    return next;
  end loop;
end $$;
revoke all on function ponuky.skuska_webov() from public, anon, authenticated;
select * from ponuky.skuska_webov();
