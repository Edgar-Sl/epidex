-- Cuentas de Epidex en Supabase.
--
-- Pégalo entero en Supabase > SQL Editor > New query > Run. Se puede volver a
-- ejecutar sin romper nada (todo es "if not exists" / "or replace").
--
--   profiles       nombre y foto de cada entrenador
--   daily_answers  el calendario con la respuesta de cada día y modo (nadie
--                  puede leerlo desde el navegador; lo rellena daily_answers.sql)
--   results        las partidas terminadas, COMPROBADAS en el servidor: solo se
--                  pueden añadir con record_result() (una por día y modo, solo
--                  la de hoy o ayer, y que de verdad acierte o agote los intentos).
--                  Las estadísticas, las rachas y la Pokédex salen de aquí, así
--                  que tocar el localStorage no sirve para hacer trampa.
--   progress       solo la partida a medias de cada modo, para seguirla en otro
--                  dispositivo ("gen1:game"...). No cuenta para nada más.
--   avatars        fotos de perfil subidas (bucket público, cada uno en su carpeta)
--   friendships, gifts               amigos y regalo diario (sección "Amigos")
--   battles, battle_queue            combates y ranking (sección "Combates y ranking")
--
-- Cada usuario solo puede leer lo suyo y escribir solo por las vías de arriba
-- (Row Level Security).

-- ---- Perfiles ----------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text check (char_length(name) between 1 and 24),
  avatar text check (char_length(avatar) <= 500),
  -- Cuándo se añadió el progreso de invitado (solo se hace una vez por cuenta).
  imported_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles: ver el mío" on public.profiles;
create policy "profiles: ver el mío" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);

drop policy if exists "profiles: crear el mío" on public.profiles;
create policy "profiles: crear el mío" on public.profiles
  for insert to authenticated with check ((select auth.uid()) = id);

drop policy if exists "profiles: cambiar el mío" on public.profiles;
create policy "profiles: cambiar el mío" on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

-- imported_at solo lo cambia import_guest_progress(); el navegador, nombre y foto.
revoke insert, update on public.profiles from anon, authenticated;
grant insert (id, name, avatar) on public.profiles to authenticated;
grant update (name, avatar) on public.profiles to authenticated;

-- ---- Calendario (secreto) ---------------------------------------------------

create table if not exists public.daily_answers (
  mode text not null,
  date date not null,
  number int not null,
  puzzle_id text not null,
  answer text not null,
  primary key (mode, date)
);

-- RLS sin ninguna política: nadie lo lee desde fuera; solo las funciones de abajo.
alter table public.daily_answers enable row level security;
revoke all on public.daily_answers from anon, authenticated;

-- ---- Partidas comprobadas -------------------------------------------------------

create table if not exists public.results (
  user_id uuid not null references auth.users (id) on delete cascade,
  mode text not null,
  date date not null,
  puzzle_id text not null,
  answer text not null,
  status text not null check (status in ('won', 'lost')),
  score smallint check (score between 1 and 6), -- intentos usados al acertar
  hint text,
  game jsonb,            -- la partida tal cual (intentos...), para verla en otro dispositivo
  imported boolean not null default false, -- vino del progreso de invitado
  created_at timestamptz not null default now(),
  primary key (user_id, mode, date)
);

alter table public.results enable row level security;

drop policy if exists "results: ver las mías" on public.results;
create policy "results: ver las mías" on public.results
  for select to authenticated using ((select auth.uid()) = user_id);
-- Sin políticas de insert/update/delete: solo se escriben con las funciones.
revoke insert, update, delete on public.results from anon, authenticated;

-- Día de hoy en el calendario del juego (cambia a medianoche de Madrid).
create or replace function public.game_today()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Europe/Madrid')::date
$$;

-- Registra una partida terminada. La comprueba contra el calendario:
--  - solo la de hoy (o la de ayer, si se acabó pasada la medianoche);
--  - intentos válidos: "guess" (con id) o "skip", como mucho 6;
--  - ganada si y solo si el último intento es la respuesta; perdida si se
--    agotaron los 6 sin acertar. A medias no se acepta;
--  - la primera que llega es la buena: no se puede repetir para mejorarla.
-- Devuelve la fila guardada (la que ya hubiera, si se repite).
create or replace function public.record_result(p_mode text, p_date date, p_game jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_day public.daily_answers;
  v_attempts jsonb := p_game -> 'attempts';
  v_n int;
  v_a jsonb;
  v_status text;
  v_score int;
  v_hint text := left(p_game ->> 'hint', 20);
  v_out jsonb;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_date not between public.game_today() - 1 and public.game_today() then
    raise exception 'date out of range' using errcode = '22023';
  end if;
  select * into v_day from public.daily_answers where mode = p_mode and date = p_date;
  if not found then
    raise exception 'no puzzle' using errcode = '22023';
  end if;
  if p_game ->> 'puzzleId' is distinct from v_day.puzzle_id then
    raise exception 'wrong puzzle' using errcode = '22023';
  end if;
  if jsonb_typeof(v_attempts) is distinct from 'array' then
    raise exception 'bad attempts' using errcode = '22023';
  end if;
  v_n := jsonb_array_length(v_attempts);
  if v_n < 1 or v_n > 6 then
    raise exception 'bad attempts' using errcode = '22023';
  end if;
  for i in 0 .. v_n - 1 loop
    v_a := v_attempts -> i;
    if v_a ->> 'type' = 'guess' and v_a ->> 'id' = v_day.answer then
      if i <> v_n - 1 then
        raise exception 'attempts after the answer' using errcode = '22023';
      end if;
      v_status := 'won';
      v_score := i + 1;
    elsif not (v_a ->> 'type' = 'skip' or (v_a ->> 'type' = 'guess' and v_a ->> 'id' ~ '^[0-9]{1,4}$')) then
      raise exception 'bad attempt' using errcode = '22023';
    end if;
  end loop;
  if v_status is null then
    if v_n < 6 then
      raise exception 'game not finished' using errcode = '22023';
    end if;
    v_status := 'lost';
  end if;

  insert into public.results (user_id, mode, date, puzzle_id, answer, status, score, hint, game)
  values (
    v_uid, p_mode, p_date, v_day.puzzle_id, v_day.answer, v_status, v_score, v_hint,
    jsonb_build_object(
      'puzzleId', v_day.puzzle_id, 'number', v_day.number, 'date', p_date,
      'answer', v_day.answer, 'levels', p_game -> 'levels', 'attempts', v_attempts,
      'status', v_status, 'hint', v_hint, 'version', 1
    )
  )
  on conflict (user_id, mode, date) do nothing;

  select to_jsonb(r) into v_out from public.results r
  where r.user_id = v_uid and r.mode = p_mode and r.date = p_date;
  return v_out;
end $$;

revoke execute on function public.record_result(text, date, jsonb) from public, anon;
grant execute on function public.record_result(text, date, jsonb) to authenticated;

-- Añade a la cuenta lo jugado sin cuenta en este navegador. Solo una vez por
-- cuenta (la primera vez que se entra con progreso de invitado). Cada día se
-- comprueba contra el calendario (que exista, que no sea futuro) y no pisa los
-- días que la cuenta ya tenga. p_items: [{"mode": "gen1", "date": "2026-11-20", "result": "3" | "fail"}].
create or replace function public.import_guest_progress(p_items jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_count int := 0;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  -- Solo una vez por cuenta: lo de invitado no se puede comprobar (con qué intentos se acertó).
  if (select imported_at from public.profiles where id = v_uid) is not null then
    return 0;
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 20000 then
    raise exception 'bad items' using errcode = '22023';
  end if;

  with items as (
    select distinct on (i ->> 'mode', i ->> 'date')
      i ->> 'mode' as mode, (i ->> 'date')::date as date, i ->> 'result' as result
    from jsonb_array_elements(p_items) as i
    where i ->> 'date' ~ '^\d{4}-\d{2}-\d{2}$'
      and i ->> 'result' in ('1', '2', '3', '4', '5', '6', 'fail')
  ), ins as (
    insert into public.results (user_id, mode, date, puzzle_id, answer, status, score, imported)
    select v_uid, d.mode, d.date, d.puzzle_id, d.answer,
      case when it.result = 'fail' then 'lost' else 'won' end,
      case when it.result = 'fail' then null else it.result::int end,
      true
    from items it
    join public.daily_answers d on d.mode = it.mode and d.date = it.date
    where it.date <= public.game_today()
    on conflict (user_id, mode, date) do nothing
    returning 1
  )
  select count(*) into v_count from ins;

  if v_count > 0 then
    update public.profiles set imported_at = now() where id = v_uid;
  end if;
  return v_count;
end $$;

revoke execute on function public.import_guest_progress(jsonb) from public, anon;
grant execute on function public.import_guest_progress(jsonb) to authenticated;

-- ---- Partida a medias ----------------------------------------------------------

create table if not exists public.progress (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  -- Un progreso normal ocupa unos pocos KB; esto solo frena abusos.
  constraint progress_size check (pg_column_size(data) < 2000000)
);

alter table public.progress enable row level security;

drop policy if exists "progress: ver el mío" on public.progress;
create policy "progress: ver el mío" on public.progress
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "progress: crear el mío" on public.progress;
create policy "progress: crear el mío" on public.progress
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "progress: cambiar el mío" on public.progress;
create policy "progress: cambiar el mío" on public.progress
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ---- updated_at automático ---------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

drop trigger if exists progress_touch on public.progress;
create trigger progress_touch before update on public.progress
  for each row execute function public.touch_updated_at();

-- ---- Perfil al registrarse ---------------------------------------------------
-- Con Google: su nombre y su foto. Con correo: lo de antes de la @ (o el nombre
-- que se escribió al crear la cuenta) y sin foto (el juego pone a Pikachu).

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, name, avatar)
  values (
    new.id,
    left(coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(split_part(new.email, '@', 1), ''),
      'Entrenador'
    ), 24),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---- Borrar la cuenta (desde el propio juego) --------------------------------
-- Borra el usuario; el perfil y el progreso caen con él (on delete cascade).
-- Las fotos subidas las borra antes el navegador con la API de Storage.

create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---- Fotos de perfil (Storage) -----------------------------------------------
-- Bucket público (las fotos se ven con un enlace) de máximo 512 KB por foto.
-- Cada usuario sube solo a su carpeta: avatars/<su id>/...

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 524288, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatars: subir a mi carpeta" on storage.objects;
create policy "avatars: subir a mi carpeta" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "avatars: ver mi carpeta" on storage.objects;
create policy "avatars: ver mi carpeta" on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "avatars: cambiar mi carpeta" on storage.objects;
create policy "avatars: cambiar mi carpeta" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "avatars: borrar de mi carpeta" on storage.objects;
create policy "avatars: borrar de mi carpeta" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- =============================================================================
-- Amigos
-- =============================================================================
--   profiles.friend_code  código para añadirte (va en tu QR y en tu enlace)
--   friendships           amistades (mutuas: un par por fila, user_a < user_b)
--   gifts                 el regalo diario de uno a otro (uno por día y amigo);
--                         los días en que os enviáis los dos suman racha de amistad
-- Los amigos ven tu nombre, tu foto y tu progreso, pero NO qué Pokémon ha salido
-- hoy (solo si acertaste y en cuántos intentos): friends_overview() lo filtra.

-- Código de 8 caracteres sin los que se confunden (0/O, 1/I/L).
create or replace function public.gen_friend_code()
returns text language sql volatile set search_path = '' as $$
  select string_agg(substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ', 1 + floor(random() * 31)::int, 1), '')
  from generate_series(1, 8)
$$;

alter table public.profiles add column if not exists friend_code text default public.gen_friend_code();
update public.profiles set friend_code = public.gen_friend_code() where friend_code is null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_friend_code_key') then
    alter table public.profiles add constraint profiles_friend_code_key unique (friend_code);
  end if;
end $$;

create table if not exists public.friendships (
  user_a uuid not null references auth.users (id) on delete cascade,
  user_b uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);

alter table public.friendships enable row level security;
drop policy if exists "friendships: las mías" on public.friendships;
create policy "friendships: las mías" on public.friendships
  for select to authenticated using ((select auth.uid()) in (user_a, user_b));
revoke insert, update, delete on public.friendships from anon, authenticated;

create table if not exists public.gifts (
  sender uuid not null references auth.users (id) on delete cascade,
  receiver uuid not null references auth.users (id) on delete cascade,
  day date not null,
  sticker text not null check (sticker in ('hi', 'cheer', 'fire', 'win', 'gg')),
  created_at timestamptz not null default now(),
  primary key (sender, receiver, day)
);

alter table public.gifts enable row level security;
drop policy if exists "gifts: los míos" on public.gifts;
create policy "gifts: los míos" on public.gifts
  for select to authenticated using ((select auth.uid()) in (sender, receiver));
revoke insert, update, delete on public.gifts from anon, authenticated;

create index if not exists gifts_receiver on public.gifts (receiver, day);

-- Nombre y foto del dueño de un código (para "¿Añadir a Ash?"). Nada más.
create or replace function public.friend_preview(p_code text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', p.name, 'avatar', p.avatar)
  from public.profiles p where p.friend_code = upper(trim(p_code))
$$;
revoke execute on function public.friend_preview(text) from public;
grant execute on function public.friend_preview(text) to anon, authenticated;

-- Añade (a los dos a la vez) al dueño del código. Devuelve su id, nombre y foto.
create or replace function public.add_friend(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_friend public.profiles;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  select * into v_friend from public.profiles where friend_code = upper(trim(p_code));
  if not found then
    raise exception 'friend code not found' using errcode = 'P0002';
  end if;
  if v_friend.id = v_uid then
    raise exception 'that is your own code' using errcode = '22023';
  end if;
  if (select count(*) from public.friendships where v_uid in (user_a, user_b)) >= 200 then
    raise exception 'too many friends' using errcode = '22023';
  end if;
  insert into public.friendships (user_a, user_b)
  values (least(v_uid, v_friend.id), greatest(v_uid, v_friend.id))
  on conflict do nothing;
  return jsonb_build_object('id', v_friend.id, 'name', v_friend.name, 'avatar', v_friend.avatar);
end $$;
revoke execute on function public.add_friend(text) from public, anon;
grant execute on function public.add_friend(text) to authenticated;

create or replace function public.remove_friend(p_friend uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.friendships
  where user_a = least(auth.uid(), p_friend) and user_b = greatest(auth.uid(), p_friend);
$$;
revoke execute on function public.remove_friend(uuid) from public, anon;
grant execute on function public.remove_friend(uuid) to authenticated;

-- El regalo de hoy a un amigo (se puede cambiar de pegatina el mismo día).
create or replace function public.send_gift(p_friend uuid, p_sticker text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.friendships
    where user_a = least(v_uid, p_friend) and user_b = greatest(v_uid, p_friend)
  ) then
    raise exception 'not friends' using errcode = '22023';
  end if;
  insert into public.gifts (sender, receiver, day, sticker)
  values (v_uid, p_friend, public.game_today(), p_sticker)
  on conflict (sender, receiver, day) do update set sticker = excluded.sticker, created_at = now();
end $$;
revoke execute on function public.send_gift(uuid, text) from public, anon;
grant execute on function public.send_gift(uuid, text) to authenticated;

-- Todo lo que se enseña de cada amigo, en una sola llamada. De hoy, solo el
-- resultado de cada modo (sin el Pokémon); capturas, solo las de días anteriores.
create or replace function public.friends_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_today date := public.game_today();
  v_out jsonb;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  with f as (
    select case when fs.user_a = v_uid then fs.user_b else fs.user_a end as id, fs.created_at
    from public.friendships fs where v_uid in (fs.user_a, fs.user_b)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', f.id,
    'name', p.name,
    'avatar', p.avatar,
    'since', f.created_at,
    -- Combates (columnas de la sección "Combates y ranking", más abajo).
    'team', p.team,
    'online', coalesce(p.last_seen > now() - interval '2 minutes', false),
    'wins', public.battle_wins(f.id),
    'caught', (select count(distinct r.answer) from public.results r
               where r.user_id = f.id and r.status = 'won'),
    'seen', (select count(distinct r.answer) from public.results r
             where r.user_id = f.id and not exists (
               select 1 from public.results w
               where w.user_id = f.id and w.answer = r.answer and w.status = 'won')),
    'caught_ids', (select coalesce(jsonb_agg(distinct r.answer), '[]'::jsonb) from public.results r
                   where r.user_id = f.id and r.status = 'won' and r.date < v_today),
    'today', (select coalesce(jsonb_agg(jsonb_build_object('mode', r.mode, 'status', r.status, 'score', r.score)), '[]'::jsonb)
              from public.results r where r.user_id = f.id and r.date = v_today),
    'recent', (select coalesce(jsonb_agg(x order by x.date desc), '[]'::jsonb) from (
                 select r.answer, r.mode, r.puzzle_id, r.date from public.results r
                 where r.user_id = f.id and r.status = 'won' and r.date < v_today
                 order by r.date desc limit 8) x),
    'days', (select coalesce(jsonb_agg(d.date order by d.date desc), '[]'::jsonb) from (
               select distinct r.date from public.results r
               where r.user_id = f.id and r.date > v_today - 400) d),
    'gifts', (select coalesce(jsonb_agg(jsonb_build_object('mine', g.sender = v_uid, 'day', g.day, 'sticker', g.sticker)
                                        order by g.day desc), '[]'::jsonb)
              from public.gifts g
              where ((g.sender = v_uid and g.receiver = f.id) or (g.sender = f.id and g.receiver = v_uid))
                and g.day > v_today - 400)
  ) order by p.name), '[]'::jsonb)
  into v_out
  from f join public.profiles p on p.id = f.id;
  return jsonb_build_object('today', v_today, 'friends', v_out);
end $$;
revoke execute on function public.friends_overview() from public, anon;
grant execute on function public.friends_overview() to authenticated;

-- =============================================================================
-- Combates y ranking
-- =============================================================================
--   profiles.team      tu equipo de 3 (ids: "025"...): Pokémon capturados o
--                      los de siempre (los de las fotos de perfil). Lo comprueba set_team().
--   profiles.ranked    si sales en el ranking global (los amigos te ven siempre)
--   profiles.last_seen última señal de vida (para "en línea" en tus amigos)
--   battles            combates: retos a amigos en directo ('friend'), rivales al
--                      azar ('online') y victorias contra el equipo de un amigo
--                      que no estaba conectado ('team', una al día por amigo)
--   battle_queue       quién está buscando rival ahora mismo
--
-- El combate en directo lo ejecuta el navegador del anfitrión (p1) y los dos
-- se hablan por un canal de Realtime ("battle-<id>", solo lo conocen ellos).
-- Al acabar, cada uno manda quién ha ganado (report_battle): cuenta solo si
-- coinciden (o si uno no dice nada en 3 minutos, p. ej. porque se fue).
-- Para el ranking cuentan como mucho 3 victorias al día contra el mismo rival.
--
-- Liga (combates online al azar): puntos tipo Elo por temporada (un mes, en
-- league), con extra en las 3 primeras victorias del día y sin puntos tras 3
-- combates el mismo día contra el mismo rival. Se emparejan por puntos.

alter table public.profiles add column if not exists team text[];
alter table public.profiles add column if not exists ranked boolean not null default true;
alter table public.profiles add column if not exists last_seen timestamptz;
grant update (ranked) on public.profiles to authenticated;

-- @usuario: único (sin distinguir mayúsculas), 3 a 16 letras, números o _.
-- Se elige con set_username(); el "name" de siempre sigue siendo el nombre visible.
alter table public.profiles add column if not exists username text
  check (username ~ '^[a-z0-9_]{3,16}$');
create unique index if not exists profiles_username_key on public.profiles (username);

create or replace function public.set_username(p_username text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text := lower(trim(both from coalesce(p_username, '')));
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  v_name := ltrim(v_name, '@');
  if v_name !~ '^[a-z0-9_]{3,16}$' then
    raise exception 'bad username' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles where username = v_name and id <> v_uid) then
    raise exception 'username taken' using errcode = '23505';
  end if;
  update public.profiles set username = v_name where id = v_uid;
  return v_name;
end $$;
revoke execute on function public.set_username(text) from public, anon;
grant execute on function public.set_username(text) to authenticated;

-- Los Pokémon que se pueden llevar sin haberlos capturado.
create or replace function public.starter_ids()
returns text[] language sql immutable set search_path = '' as $$
  select array['025', '001', '004', '007', '133']
$$;

-- Guarda tu equipo: 1 a 3 Pokémon distintos, capturados (o de los de siempre).
create or replace function public.set_team(p_team text[])
returns text[] language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_id text;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_team is null or cardinality(p_team) not between 1 and 3
     or cardinality(p_team) <> (select count(distinct x) from unnest(p_team) x) then
    raise exception 'bad team' using errcode = '22023';
  end if;
  foreach v_id in array p_team loop
    if v_id !~ '^[0-9]{3,4}$' then
      raise exception 'bad team' using errcode = '22023';
    end if;
    if not (v_id = any (public.starter_ids())) and not exists (
      select 1 from public.results r where r.user_id = v_uid and r.answer = v_id and r.status = 'won'
    ) then
      raise exception 'not caught: %', v_id using errcode = '22023';
    end if;
  end loop;
  update public.profiles set team = p_team where id = v_uid;
  return p_team;
end $$;
revoke execute on function public.set_team(text[]) from public, anon;
grant execute on function public.set_team(text[]) to authenticated;

-- "Sigo aquí" (cada minuto con la web abierta): tus amigos te ven en línea.
create or replace function public.heartbeat()
returns void language sql security definer set search_path = '' as $$
  update public.profiles set last_seen = now() where id = auth.uid();
$$;
revoke execute on function public.heartbeat() from public, anon;
grant execute on function public.heartbeat() to authenticated;

create table if not exists public.battles (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('friend', 'online', 'team')),
  p1 uuid not null references auth.users (id) on delete cascade, -- anfitrión (o quien ganó, en 'team')
  p2 uuid not null references auth.users (id) on delete cascade,
  status text not null default 'invited'
    check (status in ('invited', 'active', 'done', 'declined', 'cancelled', 'disputed')),
  seed int not null default floor(random() * 2147483647)::int,
  team1 text[],
  team2 text[],
  winner uuid,            -- null en un combate acabado = empate
  report1 text check (report1 in ('p1', 'p2', 'draw')),
  report2 text check (report2 in ('p1', 'p2', 'draw')),
  reported_at timestamptz,
  day date not null default public.game_today(),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  check (p1 <> p2)
);

create index if not exists battles_p1 on public.battles (p1, status);
create index if not exists battles_p2 on public.battles (p2, status);
create index if not exists battles_winner on public.battles (winner) where status = 'done';
-- Contra el equipo de un amigo: una victoria al día por amigo.
create unique index if not exists battles_team_daily on public.battles (p1, p2, day) where kind = 'team';

alter table public.battles enable row level security;
drop policy if exists "battles: los míos" on public.battles;
create policy "battles: los míos" on public.battles
  for select to authenticated using ((select auth.uid()) in (p1, p2));
revoke insert, update, delete on public.battles from anon, authenticated;

-- Para enterarse al momento de los retos (Realtime de cambios en la tabla).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'battles') then
    alter publication supabase_realtime add table public.battles;
  end if;
end $$;

create table if not exists public.battle_queue (
  user_id uuid primary key references auth.users (id) on delete cascade,
  team text[] not null,
  updated_at timestamptz not null default now()
);
alter table public.battle_queue add column if not exists joined_at timestamptz not null default now();
alter table public.battle_queue enable row level security;
revoke all on public.battle_queue from anon, authenticated;

alter table public.battles add column if not exists rated boolean not null default false;
alter table public.battles add column if not exists delta1 int;
alter table public.battles add column if not exists delta2 int;

-- Puntos de liga de cada temporada ('2026-12').
create table if not exists public.league (
  user_id uuid not null references auth.users (id) on delete cascade,
  season text not null,
  rating int not null default 1000,
  games int not null default 0,
  wins int not null default 0,
  peak int not null default 1000,
  primary key (user_id, season)
);
create index if not exists league_season on public.league (season, rating desc);
alter table public.league enable row level security;
revoke all on public.league from anon, authenticated;

create or replace function public.league_season(p_day date)
returns text language sql immutable set search_path = '' as $$
  select to_char(p_day, 'YYYY-MM')
$$;

-- Puntos de liga de esta temporada (1000 si aún no ha jugado).
create or replace function public.my_rating(p_user uuid)
returns int language sql stable set search_path = '' as $$
  select coalesce((select rating from public.league
                   where user_id = p_user and season = public.league_season(public.game_today())), 1000)
$$;
revoke execute on function public.my_rating(uuid) from public, anon, authenticated;

-- Aplica los puntos de los combates online acabados que aún no los tienen.
-- Si los dos dicen haber ganado ('disputed'), cuenta como derrota para los
-- dos: mentir sobre el resultado nunca sirve para no perder puntos.
create or replace function public.rate_pending()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_b public.battles;
  v_season text;
  v_r1 int;
  v_r2 int;
  v_score numeric;
  v_exp numeric;
  v_d1 int;
  v_d2 int;
  v_same int;
  v_bonus numeric;
begin
  for v_b in
    select * from public.battles
    where kind = 'online' and status in ('done', 'disputed') and not rated
    order by finished_at
    for update skip locked
  loop
    v_season := public.league_season(v_b.day);
    insert into public.league (user_id, season) values (v_b.p1, v_season), (v_b.p2, v_season)
    on conflict do nothing;
    select rating into v_r1 from public.league where user_id = v_b.p1 and season = v_season;
    select rating into v_r2 from public.league where user_id = v_b.p2 and season = v_season;
    v_score := case when v_b.winner = v_b.p1 then 1 when v_b.winner = v_b.p2 then 0 else 0.5 end;
    v_exp := 1 / (1 + power(10, (v_r2 - v_r1) / 400.0));
    -- Contra el mismo rival, solo los 3 primeros del día dan puntos.
    select count(*) into v_same from public.battles
    where kind = 'online' and rated and day = v_b.day
      and least(p1, p2) = least(v_b.p1, v_b.p2) and greatest(p1, p2) = greatest(v_b.p1, v_b.p2);
    if v_same >= 3 then
      v_d1 := 0;
      v_d2 := 0;
    elsif v_b.status = 'disputed' then
      v_d1 := least(0, round(32 * (0 - v_exp)));
      v_d2 := least(0, round(32 * (0 - (1 - v_exp))));
    else
      v_d1 := round(32 * (v_score - v_exp));
      v_d2 := -v_d1;
      -- Las 3 primeras victorias del día valen la mitad más.
      if v_b.winner is not null then
        select count(*) into v_same from public.battles
        where kind = 'online' and rated and day = v_b.day and winner = v_b.winner;
        v_bonus := case when v_same < 3 then 1.5 else 1 end;
        if v_b.winner = v_b.p1 then v_d1 := round(v_d1 * v_bonus); else v_d2 := round(v_d2 * v_bonus); end if;
      end if;
    end if;
    update public.league set rating = greatest(0, rating + v_d1), games = games + 1,
      wins = wins + coalesce((v_b.winner = v_b.p1)::int, 0), peak = greatest(peak, rating + v_d1)
    where user_id = v_b.p1 and season = v_season;
    update public.league set rating = greatest(0, rating + v_d2), games = games + 1,
      wins = wins + coalesce((v_b.winner = v_b.p2)::int, 0), peak = greatest(peak, rating + v_d2)
    where user_id = v_b.p2 and season = v_season;
    update public.battles set rated = true, delta1 = v_d1, delta2 = v_d2 where id = v_b.id;
  end loop;
end $$;
revoke execute on function public.rate_pending() from public, anon, authenticated;

create or replace function public.are_friends(p_a uuid, p_b uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.friendships
                 where user_a = least(p_a, p_b) and user_b = greatest(p_a, p_b))
$$;
revoke execute on function public.are_friends(uuid, uuid) from public, anon, authenticated;

-- Pone en orden los combates olvidados: retos sin respuesta, combates que
-- nadie acabó y los que solo uno dio por acabados (cuenta lo que dijo).
create or replace function public.settle_battles()
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.battles set status = 'cancelled'
  where status = 'invited' and created_at < now() - interval '3 minutes';
  update public.battles set status = 'cancelled', finished_at = now()
  where status = 'active' and report1 is null and report2 is null and started_at < now() - interval '30 minutes';
  update public.battles b set
    status = 'done',
    finished_at = now(),
    winner = case coalesce(b.report1, b.report2) when 'p1' then b.p1 when 'p2' then b.p2 end
  where b.status = 'active' and (b.report1 is null) <> (b.report2 is null)
    and b.reported_at < now() - interval '3 minutes';
  perform public.rate_pending();
end $$;
revoke execute on function public.settle_battles() from public, anon, authenticated;

-- Todo lo que hace falta para jugar un combate (solo a sus dos jugadores).
create or replace function public.battle_info(p_battle uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', b.id, 'kind', b.kind, 'status', b.status, 'seed', b.seed,
    'p1', jsonb_build_object('id', b.p1, 'name', a.name, 'username', a.username, 'avatar', a.avatar,
                             'team', b.team1, 'rating', public.my_rating(b.p1)),
    'p2', jsonb_build_object('id', b.p2, 'name', c.name, 'username', c.username, 'avatar', c.avatar,
                             'team', b.team2, 'rating', public.my_rating(b.p2)),
    'winner', b.winner, 'created_at', b.created_at, 'started_at', b.started_at
  )
  from public.battles b
  join public.profiles a on a.id = b.p1
  join public.profiles c on c.id = b.p2
  where b.id = p_battle and auth.uid() in (b.p1, b.p2)
$$;
revoke execute on function public.battle_info(uuid) from public, anon;
grant execute on function public.battle_info(uuid) to authenticated;

-- Retar a un amigo a un combate en directo. Devuelve el id del combate.
create or replace function public.challenge_friend(p_friend uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_team text[];
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if not public.are_friends(v_uid, p_friend) then
    raise exception 'not friends' using errcode = '22023';
  end if;
  select team into v_team from public.profiles where id = v_uid;
  if v_team is null then
    raise exception 'no team' using errcode = '22023';
  end if;
  -- Un reto pendiente a la vez.
  update public.battles set status = 'cancelled' where p1 = v_uid and status = 'invited';
  insert into public.battles (kind, p1, p2, team1) values ('friend', v_uid, p_friend, v_team)
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.challenge_friend(uuid) from public, anon;
grant execute on function public.challenge_friend(uuid) to authenticated;

-- Aceptar (con tu equipo) o rechazar un reto.
create or replace function public.answer_challenge(p_battle uuid, p_accept boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_team text[];
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  perform public.settle_battles();
  if not exists (select 1 from public.battles where id = p_battle and p2 = v_uid and status = 'invited') then
    raise exception 'challenge expired' using errcode = 'P0002';
  end if;
  if not p_accept then
    update public.battles set status = 'declined' where id = p_battle;
    return null;
  end if;
  select team into v_team from public.profiles where id = v_uid;
  if v_team is null then
    raise exception 'no team' using errcode = '22023';
  end if;
  update public.battles set status = 'active', team2 = v_team, started_at = now() where id = p_battle;
  return public.battle_info(p_battle);
end $$;
revoke execute on function public.answer_challenge(uuid, boolean) from public, anon;
grant execute on function public.answer_challenge(uuid, boolean) to authenticated;

-- El que retó se arrepiente (o se cansa de esperar).
create or replace function public.cancel_challenge(p_battle uuid)
returns void language sql security definer set search_path = '' as $$
  update public.battles set status = 'cancelled'
  where id = p_battle and p1 = auth.uid() and status = 'invited';
$$;
revoke execute on function public.cancel_challenge(uuid) from public, anon;
grant execute on function public.cancel_challenge(uuid) to authenticated;

-- Retos que te han hecho (los de los últimos 2 minutos) y el estado del tuyo.
create or replace function public.battle_inbox()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', b.id, 'from', jsonb_build_object('id', b.p1, 'name', p.name, 'avatar', p.avatar),
    'created_at', b.created_at) order by b.created_at desc), '[]'::jsonb)
  from public.battles b join public.profiles p on p.id = b.p1
  where b.p2 = auth.uid() and b.status = 'invited' and b.created_at > now() - interval '2 minutes'
$$;
revoke execute on function public.battle_inbox() from public, anon;
grant execute on function public.battle_inbox() to authenticated;

-- Buscar rival al azar. Se llama cada 2 s mientras buscas: si hay alguien
-- esperando, se crea el combate (anfitrión: el que llevaba más rato); si no,
-- te quedas en la cola. Devuelve el combate o null.
create or replace function public.find_match()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_team text[];
  v_other public.battle_queue;
  v_id uuid;
  v_rating int;
  v_joined timestamptz;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  -- ¿Alguien me ha emparejado mientras esperaba?
  select b.id into v_id from public.battles b
  where b.kind = 'online' and b.status = 'active' and v_uid in (b.p1, b.p2)
    and b.started_at > now() - interval '30 seconds'
    and (case when b.p1 = v_uid then b.report1 else b.report2 end) is null
  order by b.started_at desc limit 1;
  if v_id is not null then
    delete from public.battle_queue where user_id = v_uid;
    return public.battle_info(v_id);
  end if;

  select team into v_team from public.profiles where id = v_uid;
  if v_team is null then
    raise exception 'no team' using errcode = '22023';
  end if;
  delete from public.battle_queue where updated_at < now() - interval '8 seconds';
  -- El rival más parecido en puntos; el margen crece cuanto más se espera.
  v_rating := public.my_rating(v_uid);
  select coalesce((select joined_at from public.battle_queue where user_id = v_uid), now()) into v_joined;
  select q.* into v_other from public.battle_queue q
  where q.user_id <> v_uid
    and abs(public.my_rating(q.user_id) - v_rating)
        <= 150 + 15 * extract(epoch from now() - least(q.joined_at, v_joined))
  order by abs(public.my_rating(q.user_id) - v_rating), q.joined_at
  limit 1 for update skip locked;
  if found then
    delete from public.battle_queue where user_id in (v_uid, v_other.user_id);
    insert into public.battles (kind, p1, p2, team1, team2, status, started_at)
    values ('online', v_other.user_id, v_uid, v_other.team, v_team, 'active', now())
    returning id into v_id;
    return public.battle_info(v_id);
  end if;
  insert into public.battle_queue (user_id, team, updated_at) values (v_uid, v_team, now())
  on conflict (user_id) do update set team = excluded.team, updated_at = now();
  return null;
end $$;
revoke execute on function public.find_match() from public, anon;
grant execute on function public.find_match() to authenticated;

create or replace function public.leave_queue()
returns void language sql security definer set search_path = '' as $$
  delete from public.battle_queue where user_id = auth.uid();
$$;
revoke execute on function public.leave_queue() from public, anon;
grant execute on function public.leave_queue() to authenticated;

-- Quién ha ganado, según tú ('p1', 'p2' o 'draw'). Solo se puede decir una vez.
create or replace function public.report_battle(p_battle uuid, p_result text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_b public.battles;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_result not in ('p1', 'p2', 'draw') then
    raise exception 'bad result' using errcode = '22023';
  end if;
  select * into v_b from public.battles where id = p_battle and v_uid in (p1, p2) for update;
  if not found or v_b.status <> 'active' then
    return jsonb_build_object('status', coalesce(v_b.status, 'missing'));
  end if;
  if v_uid = v_b.p1 and v_b.report1 is null then
    v_b.report1 := p_result;
  elsif v_uid = v_b.p2 and v_b.report2 is null then
    v_b.report2 := p_result;
  end if;
  if v_b.report1 is not null and v_b.report2 is not null then
    v_b.status := case when v_b.report1 = v_b.report2 then 'done' else 'disputed' end;
    v_b.finished_at := now();
    v_b.winner := case when v_b.status = 'done' then
      case v_b.report1 when 'p1' then v_b.p1 when 'p2' then v_b.p2 end end;
  end if;
  update public.battles set report1 = v_b.report1, report2 = v_b.report2,
    reported_at = coalesce(reported_at, now()), status = v_b.status,
    finished_at = v_b.finished_at, winner = v_b.winner
  where id = p_battle;
  if v_b.status in ('done', 'disputed') and v_b.kind = 'online' then
    perform public.rate_pending();
  end if;
  return (select jsonb_build_object('status', b.status, 'rated', b.rated,
            'delta', case when v_uid = b.p1 then b.delta1 else b.delta2 end,
            'rating', public.my_rating(v_uid))
          from public.battles b where b.id = p_battle);
end $$;
revoke execute on function public.report_battle(uuid, text) from public, anon;
grant execute on function public.report_battle(uuid, text) to authenticated;

-- Has ganado al equipo de un amigo que no estaba conectado. Cuenta una al día
-- por amigo. Devuelve true si se ha apuntado.
create or replace function public.record_team_win(p_friend uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_mine text[];
  v_theirs text[];
  v_n int;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if not public.are_friends(v_uid, p_friend) then
    raise exception 'not friends' using errcode = '22023';
  end if;
  select team into v_mine from public.profiles where id = v_uid;
  select team into v_theirs from public.profiles where id = p_friend;
  if v_mine is null or v_theirs is null then
    raise exception 'no team' using errcode = '22023';
  end if;
  insert into public.battles (kind, p1, p2, team1, team2, status, winner, started_at, finished_at)
  values ('team', v_uid, p_friend, v_mine, v_theirs, 'done', v_uid, now(), now())
  on conflict (p1, p2, day) where kind = 'team' do nothing;
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;
revoke execute on function public.record_team_win(uuid) from public, anon;
grant execute on function public.record_team_win(uuid) to authenticated;

-- ---- Ranking -------------------------------------------------------------------

-- Racha de juego: días seguidos con alguna partida, hasta hoy o ayer.
create or replace function public.play_streak(p_user uuid)
returns int language sql stable set search_path = '' as $$
  with d as (
    select distinct date from public.results where user_id = p_user
  ), g as (
    select date, date + (row_number() over (order by date desc))::int as grp from d
  )
  select case when (select max(date) from d) >= public.game_today() - 1
    then (select count(*)::int from g where grp = (select grp from g order by date desc limit 1))
    else 0 end
$$;
revoke execute on function public.play_streak(uuid) from public, anon, authenticated;

-- Victorias que cuentan: como mucho 3 al día contra el mismo rival.
create or replace function public.battle_wins(p_user uuid)
returns int language sql stable set search_path = '' as $$
  select count(*)::int from (
    select row_number() over (
      partition by case when b.p1 = p_user then b.p2 else b.p1 end, b.day order by b.finished_at
    ) as n
    -- Las victorias contra el equipo de un amigo (kind 'team') las apunta solo el
    -- que gana, sin comprobar: no cuentan para el ranking.
    from public.battles b where b.status = 'done' and b.winner = p_user and b.kind <> 'team'
  ) w where w.n <= 3
$$;
revoke execute on function public.battle_wins(uuid) from public, anon, authenticated;

-- Ranking de 'caught' (Pokémon capturados), 'streak' (racha) o 'wins'
-- (combates ganados), entre tus amigos ('friends') o de todos ('global', solo
-- quien no se haya quitado). Los 50 primeros y tu puesto.
create or replace function public.leaderboard(p_kind text, p_scope text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_season text := public.league_season(public.game_today());
  v_out jsonb;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_kind not in ('league', 'caught', 'streak', 'wins') or p_scope not in ('friends', 'global') then
    raise exception 'bad leaderboard' using errcode = '22023';
  end if;
  perform public.settle_battles();
  with pool as (
    select p.id, p.name, p.username, p.avatar, public.are_friends(v_uid, p.id) as friend
    from public.profiles p
    where p.id = v_uid
       or (p_scope = 'global' and p.ranked)
       or (p_scope = 'friends' and public.are_friends(v_uid, p.id))
  ), vals as (
    select pool.*, l.games, l.wins, case p_kind
      when 'league' then coalesce(l.rating, 1000)
      when 'caught' then (select count(distinct r.answer)::int from public.results r
                          where r.user_id = pool.id and r.status = 'won')
      when 'streak' then public.play_streak(pool.id)
      else public.battle_wins(pool.id)
    end as value,
    case when p_kind = 'league' then coalesce(l.games, 0) > 0
         else true end as active
    from pool
    left join public.league l on l.user_id = pool.id and l.season = v_season
  ), ranked as (
    select vals.*, rank() over (order by value desc) as pos
    from vals where (active and (p_kind = 'league' or value > 0)) or id = v_uid
  )
  select jsonb_build_object(
    'season', v_season,
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'pos', x.pos, 'name', x.name, 'username', x.username, 'avatar', x.avatar, 'value', x.value,
        'games', coalesce(x.games, 0), 'wins', coalesce(x.wins, 0),
        'me', x.id = v_uid, 'friend', x.friend) order by x.pos, x.name)
      from (select * from ranked order by pos, name limit 50) x), '[]'::jsonb),
    'me', (select jsonb_build_object('pos', r.pos, 'value', r.value, 'ranked', p.ranked,
             'username', p.username, 'games', coalesce(r.games, 0), 'wins', coalesce(r.wins, 0),
             'bonus_left', greatest(0, 3 - (select count(*) from public.battles b
                where b.kind = 'online' and b.rated and b.day = public.game_today() and b.winner = v_uid)))
           from ranked r join public.profiles p on p.id = r.id where r.id = v_uid),
    'total', (select count(*) from ranked where active and (p_kind = 'league' or value > 0))
  ) into v_out;
  return v_out;
end $$;
revoke execute on function public.leaderboard(text, text) from public, anon;
grant execute on function public.leaderboard(text, text) to authenticated;
