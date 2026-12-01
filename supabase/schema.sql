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
