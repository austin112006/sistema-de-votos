// Copia exacta de /supabase.sql. Si cambia uno, cambie el otro.
export const SUPABASE_SCHEMA_SQL = String.raw`-- ============================================================================
-- CÁMARA PLENARIA · Esquema Supabase, versión 4.2
-- Pegar completo en Supabase > SQL Editor > Run. Se puede ejecutar varias veces.
-- Incluye todo: sirve para un proyecto nuevo y también actualiza las versiones 1,
-- 2 y 3 sin borrar miembros, iniciativas ni votos.
--
-- Cambios de seguridad frente a la versión 1
--   * Ya no existe una clave de Presidencia conocida. Las salas que aún usen la
--     clave pública antigua (MESA-2026) quedan bloqueadas.
--   * Abrir, cerrar y calcular el resultado ocurre aquí, no en el navegador.
--   * El celular vota con un token que obtiene con su PIN. Cinco PIN fallidos
--     bloquean la curul durante un minuto.
-- ============================================================================
create extension if not exists pgcrypto with schema extensions;
set search_path = public, extensions;

-- Si el script ya se había ejecutado, retira los avisos de cambios mientras actualiza.
do $$ declare r record; begin
  for r in select c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname = 'cp_pulse' and c.relnamespace = 'public'::regnamespace loop
    execute format('drop trigger cp_pulse on public.%I', r.relname);
  end loop;
end $$;

-- 1) TABLAS -------------------------------------------------------------------
create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  title text not null,
  chamber_name text not null default 'Asamblea Legislativa',
  quorum_required integer not null default 0,   -- 0 = automático: mitad más uno
  active_motion_id uuid null,
  updated_at timestamptz not null default now()
);
create table if not exists public.session_secrets (
  session_id uuid primary key references public.sessions(id) on delete cascade,
  presidency_key_hash text not null
);
create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  full_name text not null,
  seat_number integer not null,
  faction text not null,
  faction_color text not null default '#38BDF8',
  role text not null check (role in ('Presidencia', 'Secretaría', 'Diputado')),
  attendance text not null default 'present' check (attendance in ('present', 'absent')),
  connected boolean not null default false,
  last_seen_at timestamptz null,
  created_at timestamptz not null default now(),
  unique (session_id, seat_number)
);
create table if not exists public.member_credentials (
  member_id uuid primary key references public.members(id) on delete cascade,
  pin_hash text not null,
  pin_encrypted text not null
);
create table if not exists public.motions (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  code text not null,
  motion_type text not null check (motion_type in ('Proyecto de Ley', 'Moción de Fondo', 'Moción de Orden', 'Acuerdo Institucional')),
  title text not null,
  description text not null default '',
  majority_rule text not null default 'simple' check (majority_rule in ('simple', 'absoluta', 'calificada')),
  sort_order integer not null default 1,
  round integer not null default 1,
  status text not null default 'pending' check (status in ('pending', 'open', 'closed', 'declared')),
  timer_seconds integer null,
  opened_at timestamptz null,
  closes_at timestamptz null,
  closed_at timestamptz null,
  declared_result text null check (declared_result in ('APROBADO', 'RECHAZADO', 'EMPATE')),
  declared_at timestamptz null,
  history_snapshot jsonb null,
  created_at timestamptz not null default now()
);
create table if not exists public.votes (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  motion_id uuid not null references public.motions(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  round integer not null default 1,
  choice text not null check (choice in ('favor', 'contra', 'abstencion')),
  cast_at timestamptz not null default now(),
  unique (motion_id, member_id, round)
);

-- Columnas nuevas
alter table public.motions add column if not exists history jsonb not null default '[]'::jsonb;  -- un registro por ronda
alter table public.votes   add column if not exists via text not null default 'curul';            -- 'curul' o 'mesa'
alter table public.member_credentials add column if not exists token uuid not null default gen_random_uuid();
alter table public.member_credentials add column if not exists fails integer not null default 0;
alter table public.member_credentials add column if not exists locked_until timestamptz null;
alter table public.sessions alter column quorum_required set default 0;

-- Conserva el historial de la versión 1
update public.motions set history = jsonb_build_array(history_snapshot)
  where history = '[]'::jsonb and jsonb_typeof(history_snapshot) = 'object';

-- La versión 1 permitía varias votaciones abiertas a la vez: deja solo la activa.
update public.motions m set status = 'pending', opened_at = null, closes_at = null
  from public.sessions s where s.id = m.session_id and m.status = 'open' and m.id is distinct from s.active_motion_id;
create unique index if not exists motions_one_open on public.motions(session_id) where status = 'open';

-- Bloquea las salas que aún tienen la clave publicada en el código de la versión 1.
delete from public.session_secrets where crypt('MESA-2026', presidency_key_hash) = presidency_key_hash;
-- Para recuperar una de esas salas, ejecute esto con una clave propia y vuelva a
-- guardar los PIN de los miembros desde la consola:
-- insert into public.session_secrets select id, extensions.crypt('SU-CLAVE-NUEVA', extensions.gen_salt('bf'))
--   from public.sessions where code = 'SES-2026-A1';

-- 2) PERMISOS -----------------------------------------------------------------
alter table public.sessions enable row level security;
alter table public.session_secrets enable row level security;
alter table public.members enable row level security;
alter table public.member_credentials enable row level security;
alter table public.motions enable row level security;
alter table public.votes enable row level security;

revoke all on public.sessions, public.members, public.motions, public.votes,
              public.session_secrets, public.member_credentials from anon, authenticated;
grant usage on schema public to anon, authenticated;
grant select on public.sessions, public.members, public.motions, public.votes to anon, authenticated;

do $$ declare t text; begin
  foreach t in array array['sessions','members','motions','votes'] loop
    execute format('drop policy if exists %I on public.%I', 'public_read_' || t, t);
    execute format('create policy %I on public.%I for select to anon, authenticated using (true)', 'public_read_' || t, t);
  end loop;
end $$;

-- 3) RETIRA LAS FUNCIONES DE LA VERSIÓN 1 -------------------------------------
drop function if exists public.authenticate_delegate(text, integer, text);
drop function if exists public.cast_delegate_vote(text, integer, text, uuid, text);
drop function if exists public.disconnect_delegate(text, integer);
drop function if exists public.presidency_verify(text, text);
drop function if exists public.presidency_get_pins(text, text);
drop function if exists public.presidency_upsert_member(text, text, uuid, text, integer, text, text, text, text, text);
drop function if exists public.presidency_delete_member(text, text, uuid);
drop function if exists public.presidency_sync_state(text, text, text, text, integer, uuid);
drop function if exists public.presidency_upsert_motion(text, text, jsonb);
drop function if exists public.presidency_delete_motion(text, text, uuid);
drop function if exists public.presidency_cast_vote(text, text, uuid, uuid, integer, text);
drop function if exists public.presidency_reset_motion(text, text, uuid, integer);
drop function if exists public.presidency_assert_key(text, text);

-- 4) FUNCIONES INTERNAS (no accesibles desde la aplicación) -------------------
create or replace function public.cp_fail(p_error text) returns jsonb language sql immutable set search_path = public as
$$ select jsonb_build_object('ok', false, 'error', p_error) $$;

create or replace function public.cp_auth(p_session_code text, p_presidency_key text) returns uuid
language sql stable security definer set search_path = public, extensions as $$
  select s.id from sessions s join session_secrets k on k.session_id = s.id
  where s.code = upper(trim(p_session_code)) and k.presidency_key_hash = crypt(trim(coalesce(p_presidency_key, '')), k.presidency_key_hash)
$$;

create or replace function public.cp_done(p_session uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update sessions set updated_at = clock_timestamp() where id = p_session;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.cp_voting(p_session uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from motions where session_id = p_session and status = 'open') $$;

create or replace function public.cp_quorum(p_session uuid) returns integer language sql stable security definer set search_path = public as $$
  select case when s.quorum_required between 1 and greatest(t.n, 1) then s.quorum_required else t.n / 2 + 1 end
  from sessions s, (select count(*)::int n from members where session_id = p_session) t where s.id = p_session
$$;

-- 5) SALA ---------------------------------------------------------------------
create or replace function public.create_session(p_session_code text, p_presidency_key text, p_title text, p_chamber_name text, p_quorum integer)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid; v_code text := upper(trim(p_session_code));
begin
  if length(trim(coalesce(p_presidency_key, ''))) < 10 then return cp_fail('KEY_TOO_SHORT'); end if;
  if v_code !~ '^[A-Z0-9-]{4,24}$' then return cp_fail('INVALID_CODE'); end if;
  insert into sessions (code, title, chamber_name, quorum_required) values (v_code, p_title, p_chamber_name, greatest(coalesce(p_quorum, 0), 0))
    on conflict (code) do nothing returning id into v_id;
  if v_id is null then return cp_fail('DUPLICATE_CODE'); end if;
  insert into session_secrets values (v_id, crypt(trim(p_presidency_key), gen_salt('bf')));
  return jsonb_build_object('ok', true, 'code', v_code);
end $$;

create or replace function public.session_snapshot(p_session_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s sessions;
begin
  select * into s from sessions where code = upper(trim(p_session_code));
  if not found then return cp_fail('SESSION_NOT_FOUND'); end if;
  return jsonb_build_object('ok', true, 'now', clock_timestamp(), 'session', to_jsonb(s),
    'members', coalesce((select jsonb_agg(to_jsonb(m) order by m.seat_number) from members m where m.session_id = s.id), '[]'),
    'motions', coalesce((select jsonb_agg(to_jsonb(q) - 'history_snapshot' order by q.sort_order, q.created_at) from motions q where q.session_id = s.id), '[]'),
    'votes', coalesce((select jsonb_agg(to_jsonb(v)) from votes v join motions q on q.id = v.motion_id and q.round = v.round where v.session_id = s.id and v.motion_id = s.active_motion_id), '[]'));
end $$;

create or replace function public.presidency_verify(p_session_code text, p_presidency_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if cp_auth(p_session_code, p_presidency_key) is null then return cp_fail('UNAUTHORIZED'); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.presidency_pins(p_session_code text, p_presidency_key text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare v uuid := cp_auth(p_session_code, p_presidency_key);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  return jsonb_build_object('ok', true, 'pins', coalesce((select jsonb_object_agg(c.member_id, pgp_sym_decrypt(decode(c.pin_encrypted, 'base64'), trim(p_presidency_key)))
    from member_credentials c join members m on m.id = c.member_id where m.session_id = v), '{}'));
exception when others then return jsonb_build_object('ok', true, 'pins', '{}'::jsonb);  -- PIN cifrados con una clave anterior
end $$;

create or replace function public.presidency_update_session(p_session_code text, p_presidency_key text, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_auth(p_session_code, p_presidency_key); a uuid;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  if p_patch ? 'activeMotionId' then
    if cp_voting(v) then return cp_fail('VOTING_OPEN'); end if;
    a := (p_patch->>'activeMotionId')::uuid;
    if a is not null and not exists (select 1 from motions where id = a and session_id = v) then return cp_fail('MOTION_NOT_FOUND'); end if;
    update sessions set active_motion_id = a where id = v;
  end if;
  update sessions set title = coalesce(nullif(trim(p_patch->>'title'), ''), title), chamber_name = coalesce(nullif(trim(p_patch->>'chamberName'), ''), chamber_name),
    quorum_required = greatest(coalesce((p_patch->>'quorumRequired')::int, quorum_required), 0) where id = v;
  return cp_done(v);
end $$;

-- 6) MIEMBROS -----------------------------------------------------------------
create or replace function public.presidency_save_members(p_session_code text, p_presidency_key text, p_rows jsonb, p_replace boolean) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid := cp_auth(p_session_code, p_presidency_key); r jsonb;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  if cp_voting(v) then return cp_fail('VOTING_OPEN'); end if;
  if exists (select 1 from jsonb_array_elements(p_rows) x join members m on m.id = (x->>'id')::uuid where m.session_id <> v) then return cp_fail('INVALID_DATA'); end if;
  if p_replace then delete from members where session_id = v and id not in (select (x->>'id')::uuid from jsonb_array_elements(p_rows) x); end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into members (id, session_id, full_name, seat_number, faction, faction_color, role, attendance)
      values ((r->>'id')::uuid, v, trim(r->>'fullName'), (r->>'seatNumber')::int, r->>'faction', r->>'factionColor', r->>'role', r->>'attendance')
    on conflict (id) do update set full_name = excluded.full_name, seat_number = excluded.seat_number, faction = excluded.faction,
      faction_color = excluded.faction_color, role = excluded.role, attendance = excluded.attendance;
    -- Guardar el mismo PIN no cambia nada. Uno distinto cierra el acceso del teléfono anterior.
    if r->>'pin' ~ '^[0-9]{4}$' then
      insert into member_credentials as c (member_id, pin_hash, pin_encrypted)
        values ((r->>'id')::uuid, crypt(r->>'pin', gen_salt('bf', 6)), encode(pgp_sym_encrypt(r->>'pin', trim(p_presidency_key)), 'base64'))
      on conflict (member_id) do update set
        token = case when crypt(r->>'pin', c.pin_hash) = c.pin_hash then c.token else gen_random_uuid() end,
        pin_hash = excluded.pin_hash, pin_encrypted = excluded.pin_encrypted, fails = 0, locked_until = null;
    end if;
  end loop;
  return cp_done(v);
exception when unique_violation then return cp_fail('DUPLICATE_SEAT');
  when check_violation or not_null_violation or invalid_text_representation then return cp_fail('INVALID_DATA');
end $$;

create or replace function public.presidency_delete_member(p_session_code text, p_presidency_key text, p_member_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_auth(p_session_code, p_presidency_key);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  if cp_voting(v) then return cp_fail('VOTING_OPEN'); end if;
  delete from members where id = p_member_id and session_id = v;
  return cp_done(v);
end $$;

create or replace function public.presidency_set_attendance(p_session_code text, p_presidency_key text, p_member_id uuid, p_attendance text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_auth(p_session_code, p_presidency_key);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  update members set attendance = p_attendance where id = p_member_id and session_id = v;
  return cp_done(v);
exception when check_violation then return cp_fail('INVALID_DATA');
end $$;

-- 7) ORDEN DEL DÍA ------------------------------------------------------------
create or replace function public.presidency_save_motions(p_session_code text, p_presidency_key text, p_rows jsonb, p_replace boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_auth(p_session_code, p_presidency_key);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  if exists (select 1 from jsonb_array_elements(p_rows) x join motions m on m.id = (x->>'id')::uuid where m.session_id <> v) then return cp_fail('INVALID_DATA'); end if;
  if p_replace then
    if cp_voting(v) then return cp_fail('VOTING_OPEN'); end if;
    update sessions set active_motion_id = null where id = v;
    delete from motions where session_id = v;
  end if;
  -- Lo ya votado solo puede cambiar de posición.
  insert into motions as m (id, session_id, code, motion_type, title, description, majority_rule, sort_order, timer_seconds)
    select (x->>'id')::uuid, v, trim(x->>'code'), x->>'motionType', trim(x->>'title'), coalesce(x->>'description', ''), x->>'majorityRule', (x->>'sortOrder')::int, (x->>'timerSeconds')::int
    from jsonb_array_elements(p_rows) x
  on conflict (id) do update set sort_order = excluded.sort_order,
    code          = case when m.status = 'pending' and m.history = '[]' then excluded.code else m.code end,
    motion_type   = case when m.status = 'pending' and m.history = '[]' then excluded.motion_type else m.motion_type end,
    title         = case when m.status = 'pending' and m.history = '[]' then excluded.title else m.title end,
    description   = case when m.status = 'pending' and m.history = '[]' then excluded.description else m.description end,
    majority_rule = case when m.status = 'pending' and m.history = '[]' then excluded.majority_rule else m.majority_rule end,
    timer_seconds = case when m.status = 'pending' then excluded.timer_seconds else m.timer_seconds end;
  return cp_done(v);
exception when check_violation or not_null_violation or invalid_text_representation then return cp_fail('INVALID_DATA');
end $$;

create or replace function public.presidency_delete_motion(p_session_code text, p_presidency_key text, p_motion_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_auth(p_session_code, p_presidency_key);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  delete from motions where id = p_motion_id and session_id = v and status = 'pending' and history = '[]';
  if not found then return cp_fail('MOTION_LOCKED'); end if;
  update sessions set active_motion_id = null where id = v and active_motion_id = p_motion_id;
  return cp_done(v);
end $$;

-- 8) VOTACIÓN -----------------------------------------------------------------
create or replace function public.presidency_open_voting(p_session_code text, p_presidency_key text, p_motion_id uuid, p_seconds integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_auth(p_session_code, p_presidency_key); m motions; t timestamptz;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  perform 1 from sessions where id = v for update;
  if cp_voting(v) then return cp_fail('VOTING_OPEN'); end if;
  select * into m from motions where id = p_motion_id and session_id = v for update;
  if not found then return cp_fail('MOTION_NOT_FOUND'); end if;
  if m.status <> 'pending' then return cp_fail('MOTION_LOCKED'); end if;
  if (select count(*) filter (where attendance = 'present') from members where session_id = v) < cp_quorum(v) then return cp_fail('NO_QUORUM'); end if;
  t := clock_timestamp();
  delete from votes where motion_id = m.id and round = m.round;
  update motions set status = 'open', opened_at = t, closed_at = null, declared_result = null, declared_at = null, timer_seconds = p_seconds,
    closes_at = case when coalesce(p_seconds, 0) > 0 then t + make_interval(secs => p_seconds) end where id = m.id;
  update sessions set active_motion_id = m.id where id = v;
  return cp_done(v);
end $$;

create or replace function public.presidency_close_voting(p_session_code text, p_presidency_key text, p_motion_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_auth(p_session_code, p_presidency_key); m motions; t timestamptz; f int; c int; a int; tot int; pres int; need int; q int; res text; roll jsonb;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  -- Este bloqueo espera los votos que ya están entrando. Los posteriores se rechazan.
  select * into m from motions where id = p_motion_id and session_id = v for update;
  if not found or m.status <> 'open' then return cp_fail('VOTING_CLOSED'); end if;
  t := clock_timestamp(); q := cp_quorum(v);
  select count(*), count(*) filter (where b.attendance = 'present'), count(*) filter (where b.attendance = 'present' and x.choice = 'favor'),
    count(*) filter (where b.attendance = 'present' and x.choice = 'contra'), count(*) filter (where b.attendance = 'present' and x.choice = 'abstencion'),
    coalesce(jsonb_agg(jsonb_build_object('memberId', b.id, 'seatNumber', b.seat_number, 'fullName', b.full_name, 'faction', b.faction, 'factionColor', b.faction_color,
      'role', b.role, 'attendance', b.attendance, 'choice', case when b.attendance = 'present' then x.choice end, 'via', case when b.attendance = 'present' then x.via end) order by b.seat_number), '[]')
    into tot, pres, f, c, a, roll
    from members b left join votes x on x.member_id = b.id and x.motion_id = m.id and x.round = m.round where b.session_id = v;
  need := case m.majority_rule when 'simple' then c + 1 when 'absoluta' then tot / 2 + 1 else (tot * 2 + 2) / 3 end;
  res := case when f >= need then 'APROBADO' when m.majority_rule = 'simple' and f = c then 'EMPATE' else 'RECHAZADO' end;
  update motions set status = 'closed', closed_at = t, history = history || jsonb_build_array(jsonb_build_object(
    'id', 'hist-' || m.id || '-r' || m.round, 'motionId', m.id, 'code', m.code, 'motionType', m.motion_type, 'title', m.title, 'description', m.description,
    'majorityRule', m.majority_rule, 'round', m.round, 'result', res, 'openedAt', m.opened_at, 'closedAt', t, 'declaredAt', null, 'totalMembers', tot, 'presentCount', pres,
    'absentCount', tot - pres, 'quorumRequired', q, 'hadQuorum', pres >= q, 'favorCount', f, 'contraCount', c, 'abstencionCount', a,
    'unvotedPresentCount', pres - f - c - a, 'requiredVotes', need, 'nominalVotes', roll)) where id = m.id;
  return cp_done(v) || jsonb_build_object('result', res);
end $$;

-- p_action: 'ratificar' o 'segunda_ronda' (solo con empate)
create or replace function public.presidency_declare(p_session_code text, p_presidency_key text, p_motion_id uuid, p_action text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_auth(p_session_code, p_presidency_key); m motions; i int; h jsonb; t timestamptz := clock_timestamp(); res text;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  select * into m from motions where id = p_motion_id and session_id = v for update;
  if not found or m.status <> 'closed' then return cp_fail('NOTHING_TO_DECLARE'); end if;
  i := jsonb_array_length(m.history) - 1; h := m.history->i;
  if p_action = 'segunda_ronda' then
    if h->>'result' <> 'EMPATE' then return cp_fail('NOT_A_TIE'); end if;
    update motions set history = jsonb_set(m.history, array[i::text], h || jsonb_build_object('declaredAt', t)), status = 'pending', round = m.round + 1,
      opened_at = null, closes_at = null, closed_at = null where id = m.id;
  else
    res := case when h->>'result' = 'APROBADO' then 'APROBADO' else 'RECHAZADO' end;
    update motions set history = jsonb_set(m.history, array[i::text], h || jsonb_build_object('declaredAt', t, 'result', res)), status = 'declared',
      declared_result = res, declared_at = t where id = m.id;
  end if;
  return cp_done(v);
end $$;

create or replace function public.presidency_cancel_voting(p_session_code text, p_presidency_key text, p_motion_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_auth(p_session_code, p_presidency_key);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  update motions set status = 'pending', opened_at = null, closes_at = null where id = p_motion_id and session_id = v and status = 'open';
  if not found then return cp_fail('VOTING_CLOSED'); end if;
  delete from votes x using motions m where m.id = x.motion_id and x.round = m.round and m.id = p_motion_id;
  return cp_done(v);
end $$;

-- Voto registrado por la Mesa. Queda marcado en el acta. p_choice null = retirar.
create or replace function public.presidency_cast_votes(p_session_code text, p_presidency_key text, p_motion_id uuid, p_member_ids uuid[], p_choice text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_auth(p_session_code, p_presidency_key); m motions;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  select * into m from motions where id = p_motion_id and session_id = v for share;
  if not found or m.status <> 'open' or m.closes_at < clock_timestamp() then return cp_fail('VOTING_CLOSED'); end if;
  if p_choice is null then
    delete from votes where motion_id = m.id and round = m.round and member_id = any(p_member_ids);
  else
    insert into votes (session_id, motion_id, member_id, round, choice, via)
      select v, m.id, b.id, m.round, p_choice, 'mesa' from members b where b.session_id = v and b.attendance = 'present' and b.id = any(p_member_ids)
    on conflict (motion_id, member_id, round) do update set choice = excluded.choice, via = 'mesa', cast_at = clock_timestamp();
  end if;
  return cp_done(v);
exception when check_violation then return cp_fail('INVALID_DATA');
end $$;

-- 9) CURULES ------------------------------------------------------------------
create or replace function public.authenticate_delegate(p_session_code text, p_seat_number integer, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare m members; c member_credentials; t timestamptz := clock_timestamp();
begin
  if not exists (select 1 from sessions where code = upper(trim(p_session_code))) then return cp_fail('SESSION_NOT_FOUND'); end if;
  select b.* into m from members b join sessions s on s.id = b.session_id where s.code = upper(trim(p_session_code)) and b.seat_number = p_seat_number;
  if not found then return cp_fail('MEMBER_NOT_FOUND'); end if;
  select * into c from member_credentials where member_id = m.id for update;
  if not found then return cp_fail('PIN_INVALID'); end if;
  if c.locked_until > t then return cp_fail('PIN_LOCKED'); end if;
  if c.pin_hash <> crypt(trim(p_pin), c.pin_hash) then
    update member_credentials set fails = case when c.fails >= 4 then 0 else c.fails + 1 end,
      locked_until = case when c.fails >= 4 then t + interval '1 minute' end where member_id = m.id;
    return cp_fail('PIN_INVALID');
  end if;
  update member_credentials set fails = 0, locked_until = null where member_id = m.id;
  return jsonb_build_object('ok', true, 'token', c.token, 'member', jsonb_build_object('id', m.id, 'seatNumber', m.seat_number, 'fullName', m.full_name,
    'faction', m.faction, 'factionColor', m.faction_color, 'role', m.role, 'attendance', m.attendance));
end $$;

create or replace function public.cast_delegate_vote(p_session_code text, p_member_id uuid, p_token uuid, p_motion_id uuid, p_choice text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b members; m motions;
begin
  select x.* into b from members x join sessions s on s.id = x.session_id join member_credentials c on c.member_id = x.id
    where s.code = upper(trim(p_session_code)) and x.id = p_member_id and c.token = p_token;
  if not found then return cp_fail('TOKEN_INVALID'); end if;
  if b.attendance <> 'present' then return cp_fail('MEMBER_ABSENT'); end if;
  select * into m from motions where id = p_motion_id and session_id = b.session_id for share;
  if not found or m.status <> 'open' or m.closes_at < clock_timestamp() then return cp_fail('VOTING_CLOSED'); end if;
  insert into votes (session_id, motion_id, member_id, round, choice, via) values (b.session_id, m.id, b.id, m.round, p_choice, 'curul')
  on conflict (motion_id, member_id, round) do update set choice = excluded.choice, via = 'curul', cast_at = clock_timestamp();
  return jsonb_build_object('ok', true);
exception when check_violation then return cp_fail('INVALID_DATA');
end $$;

-- 10) QUÉ PUEDE LLAMAR LA APLICACIÓN ------------------------------------------
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
    and (p.proname like 'presidency\_%' or p.proname like 'cp\_%' or p.proname in ('create_session','session_snapshot','authenticate_delegate','cast_delegate_vote')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'cp\_%' then execute format('grant execute on function %s to anon, authenticated', f.sig); end if;
  end loop;
end $$;

-- 11) TIEMPO REAL -------------------------------------------------------------
do $$ declare t text; begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then create publication supabase_realtime; end if;
  foreach t in array array['sessions','members','motions','votes'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
notify pgrst, 'reload schema';


-- ############################################################################
-- VERSIÓN 3 · Uso de la palabra, asistencia automática, voto secreto, actas
-- verificables, textos y enmiendas, auditoría, Secretaría, archivo y correo
-- VERSIÓN 4 · Recesos, votación en bloque, pantalla y página pública, mensajes,
-- votación de prueba, padrón permanente, plantillas y un teléfono por curul
-- ############################################################################

-- 12) COLUMNAS Y TABLAS NUEVAS ------------------------------------------------
alter table public.sessions add column if not exists auto_attendance boolean not null default true;
alter table public.sessions add column if not exists access_mode text not null default 'pin';
alter table public.sessions add column if not exists started_at timestamptz not null default now();
alter table public.sessions add column if not exists ended_at timestamptz null;
alter table public.sessions drop constraint if exists sessions_access_mode_check;
alter table public.sessions add constraint sessions_access_mode_check check (access_mode in ('pin', 'email', 'both'));

alter table public.session_secrets add column if not exists secretary_key_hash text null;
alter table public.member_credentials add column if not exists email text null;   -- privado: no está en members
alter table public.member_credentials alter column pin_hash drop not null;
alter table public.member_credentials alter column pin_encrypted drop not null;

alter table public.motions add column if not exists secret boolean not null default false;
alter table public.motions add column if not exists parent_id uuid null references public.motions(id) on delete cascade;
alter table public.motions add column if not exists full_text text not null default '';
alter table public.motions add column if not exists document_url text null;
alter table public.motions drop constraint if exists motions_document_url_check;
alter table public.motions add constraint motions_document_url_check check (document_url is null or document_url ~ '^https://');
alter table public.motions drop constraint if exists motions_motion_type_check;
alter table public.motions add constraint motions_motion_type_check check (motion_type in ('Proyecto de Ley', 'Moción de Fondo', 'Moción de Orden', 'Acuerdo Institucional', 'Enmienda', 'Votación en bloque'));

-- En voto secreto, votes guarda QUIÉN votó y choice queda vacío.
alter table public.votes alter column choice drop not null;
-- El QUÉ se guarda solo como suma, sin relación con ninguna persona.
create table if not exists public.secret_tally (
  motion_id uuid not null references public.motions(id) on delete cascade,
  round integer not null,
  favor integer not null default 0, contra integer not null default 0, abstencion integer not null default 0,
  primary key (motion_id, round)
);

create table if not exists public.speech_requests (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  motion_id uuid null references public.motions(id) on delete set null,
  status text not null default 'waiting' check (status in ('waiting', 'speaking', 'done', 'withdrawn')),
  position integer not null default 0,
  requested_at timestamptz not null default now(),
  started_at timestamptz null, ends_at timestamptz null, ended_at timestamptz null
);
create unique index if not exists speech_one_speaking on public.speech_requests(session_id) where status = 'speaking';
create unique index if not exists speech_one_active on public.speech_requests(session_id, member_id) where status in ('waiting', 'speaking');

create table if not exists public.attendance_log (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.sessions(id),
  member_id uuid not null, full_name text not null, seat_number integer not null, faction text not null,
  event text not null check (event in ('entrada', 'salida')),
  actor text not null, at timestamptz not null default clock_timestamp()
);
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.sessions(id),
  at timestamptz not null default clock_timestamp(),
  actor text not null, action text not null, detail jsonb not null default '{}',
  prev_hash text not null, hash text not null
);
create table if not exists public.minutes (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id),
  number text not null unique, code text not null unique,
  content jsonb not null, hash text not null,
  issued_by text not null, issued_at timestamptz not null
);
create index if not exists speech_session_idx on public.speech_requests(session_id);
create index if not exists attendance_session_idx on public.attendance_log(session_id);
create index if not exists audit_session_idx on public.audit_log(session_id, id);

alter table public.secret_tally enable row level security;
alter table public.speech_requests enable row level security;
alter table public.attendance_log enable row level security;
alter table public.audit_log enable row level security;
alter table public.minutes enable row level security;
revoke all on public.secret_tally, public.speech_requests, public.attendance_log, public.audit_log, public.minutes from anon, authenticated;
grant select on public.speech_requests to anon, authenticated;
drop policy if exists public_read_speech on public.speech_requests;
create policy public_read_speech on public.speech_requests for select to anon, authenticated using (true);
-- secret_tally, attendance_log, audit_log y minutes solo se leen mediante funciones.

-- Versión 4
alter table public.sessions add column if not exists recess_at timestamptz null;      -- no nulo = en receso
alter table public.sessions add column if not exists recess_until timestamptz null;   -- nulo = sin hora de regreso
alter table public.sessions add column if not exists recess_reason text not null default '';
alter table public.sessions add column if not exists single_device boolean not null default true;
alter table public.sessions add column if not exists public_mode text not null default 'totals';
alter table public.sessions add column if not exists public_code text null;
alter table public.sessions add column if not exists test_return_id uuid null;
alter table public.sessions drop constraint if exists sessions_public_mode_check;
alter table public.sessions add constraint sessions_public_mode_check check (public_mode in ('off', 'totals', 'nominal'));
alter table public.member_credentials add column if not exists device_at timestamptz null;
alter table public.motions add column if not exists is_test boolean not null default false;
alter table public.motions add column if not exists block_id uuid null references public.motions(id) on delete set null;

-- Institución: padrón permanente y plantillas, con clave propia.
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(), code text not null unique, name text not null,
  key_hash text not null, created_at timestamptz not null default now()
);
create table if not exists public.org_members (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade,
  full_name text not null, seat_number integer not null check (seat_number > 0), faction text not null, faction_color text not null default '#38BDF8',
  role text not null check (role in ('Presidencia', 'Secretaría', 'Diputado')), email text null, active boolean not null default true
);
create table if not exists public.agenda_templates (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null, items jsonb not null check (jsonb_typeof(items) = 'array'), updated_at timestamptz not null default now()
);
alter table public.sessions add column if not exists org_id uuid null references public.organizations(id) on delete set null;

create table if not exists public.room_messages (
  id uuid primary key default gen_random_uuid(), session_id uuid not null references public.sessions(id) on delete cascade,
  body text not null check (length(trim(body)) between 1 and 280), urgent boolean not null default false, is_public boolean not null default false,
  hidden boolean not null default false, sent_at timestamptz not null default clock_timestamp()
);
create index if not exists messages_session_idx on public.room_messages(session_id, sent_at);

-- Lo único que Realtime publica: "algo cambió en la sala". No contiene datos.
create table if not exists public.room_pulse (session_id uuid primary key, rev bigint not null default 1);

alter table public.organizations enable row level security;
alter table public.org_members enable row level security;
alter table public.agenda_templates enable row level security;
alter table public.room_messages enable row level security;
alter table public.room_pulse enable row level security;
revoke all on public.organizations, public.org_members, public.agenda_templates, public.room_messages, public.room_pulse from anon, authenticated;
grant select on public.room_pulse to anon, authenticated;
drop policy if exists public_read_pulse on public.room_pulse;
create policy public_read_pulse on public.room_pulse for select to anon, authenticated using (true);

-- 13) AUDITORÍA Y BLOQUEOS ----------------------------------------------------
create or replace function public.cp_actor() returns text language sql stable set search_path = public as
$$ select coalesce(nullif(current_setting('cp.actor', true), ''), 'Presidencia') $$;

-- Cada registro incluye la huella del anterior: alterar uno rompe la cadena.
create or replace function public.cp_audit(p_session uuid, p_action text, p_detail jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_prev text; v_at timestamptz;
begin
  perform 1 from sessions where id = p_session for no key update;  -- un registro a la vez por sala
  v_at := clock_timestamp();
  select hash into v_prev from audit_log where session_id = p_session order by id desc limit 1;
  v_prev := coalesce(v_prev, '');
  insert into audit_log (session_id, at, actor, action, detail, prev_hash, hash) values (p_session, v_at, cp_actor(), p_action, p_detail, v_prev,
    encode(sha256(convert_to(concat_ws('|', v_prev, extract(epoch from v_at)::text, cp_actor(), p_action, p_detail::text), 'UTF8')), 'hex'));
end $$;

create or replace function public.cp_immutable() returns trigger language plpgsql set search_path = public as
$$ begin raise exception 'IMMUTABLE_RECORD'; end $$;
drop trigger if exists cp_immutable on public.audit_log;
drop trigger if exists cp_immutable on public.attendance_log;
drop trigger if exists cp_immutable on public.minutes;
create trigger cp_immutable before update or delete on public.audit_log for each row execute function public.cp_immutable();
create trigger cp_immutable before update or delete on public.attendance_log for each row execute function public.cp_immutable();
create trigger cp_immutable before update or delete on public.minutes for each row execute function public.cp_immutable();

-- Una sesión terminada queda en solo lectura para siempre.
create or replace function public.cp_ended() returns trigger language plpgsql security definer set search_path = public as $$
declare r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end); v uuid;
begin
  v := case when tg_table_name = 'sessions' then (r->>'id')::uuid else (r->>'session_id')::uuid end;
  if exists (select 1 from sessions where id = v and ended_at is not null) then raise exception 'SESSION_ENDED'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
do $$ declare t text; begin
  foreach t in array array['sessions','members','motions','votes','speech_requests','room_messages'] loop
    execute format('drop trigger if exists cp_ended on public.%I', t);
    execute format('create trigger cp_ended before %s on public.%I for each row execute function public.cp_ended()', case when t = 'sessions' then 'update or delete' else 'insert or update or delete' end, t);
  end loop;
end $$;

create or replace function public.cp_track_motions() returns trigger language plpgsql security definer set search_path = public as $$
declare m motions := case when tg_op = 'DELETE' then old else new end; a text; d jsonb;
begin
  d := jsonb_build_object('expediente', m.code, 'titulo', m.title, 'ronda', m.round);
  if tg_op = 'INSERT' then a := 'iniciativa_creada';
  elsif tg_op = 'DELETE' then
    if not exists (select 1 from sessions where id = m.session_id) then return null; end if;
    a := 'iniciativa_eliminada';
  elsif new.status <> old.status then
    a := case when new.status = 'open' then 'votacion_abierta' when new.status = 'closed' then 'votacion_cerrada' when new.status = 'declared' then 'resultado_declarado'
      when old.status = 'open' then 'votacion_anulada' else 'segunda_ronda' end;
    if new.status in ('closed', 'declared') then d := d || jsonb_build_object('resultado', new.history->-1->>'result'); end if;
  elsif (new.code, new.title, new.description, new.majority_rule, new.motion_type, new.secret, new.full_text, new.document_url, new.parent_id)
    is distinct from (old.code, old.title, old.description, old.majority_rule, old.motion_type, old.secret, old.full_text, old.document_url, old.parent_id) then a := 'iniciativa_editada';
  end if;
  if a is not null then perform cp_audit(m.session_id, a, d); end if;
  return null;
end $$;
drop trigger if exists cp_track on public.motions;
create trigger cp_track after insert or update or delete on public.motions for each row execute function public.cp_track_motions();

create or replace function public.cp_track_members() returns trigger language plpgsql security definer set search_path = public as $$
declare m members := case when tg_op = 'DELETE' then old else new end; d jsonb; q int; p int; was int;
begin
  if not exists (select 1 from sessions where id = m.session_id) then return null; end if;
  d := jsonb_build_object('curul', m.seat_number, 'nombre', m.full_name);
  if tg_op = 'INSERT' then perform cp_audit(m.session_id, 'miembro_agregado', d);
  elsif tg_op = 'DELETE' then perform cp_audit(m.session_id, 'miembro_eliminado', d); return null;
  elsif (new.full_name, new.seat_number, new.faction, new.role) is distinct from (old.full_name, old.seat_number, old.faction, old.role) then perform cp_audit(m.session_id, 'miembro_editado', d);
  end if;
  if (tg_op = 'INSERT' and new.attendance = 'present') or (tg_op = 'UPDATE' and new.attendance <> old.attendance) then
    insert into attendance_log (session_id, member_id, full_name, seat_number, faction, event, actor)
      values (m.session_id, m.id, m.full_name, m.seat_number, m.faction, case when m.attendance = 'present' then 'entrada' else 'salida' end, cp_actor());
    if tg_op = 'UPDATE' then
      q := cp_quorum(m.session_id);
      select count(*) into p from members where session_id = m.session_id and attendance = 'present';
      was := p - case when m.attendance = 'present' then 1 else -1 end;
      if was >= q and p < q then perform cp_audit(m.session_id, 'quorum_perdido', jsonb_build_object('presentes', p, 'requerido', q));
      elsif was < q and p >= q then perform cp_audit(m.session_id, 'quorum_alcanzado', jsonb_build_object('presentes', p, 'requerido', q)); end if;
    end if;
  end if;
  return null;
end $$;
drop trigger if exists cp_track on public.members;
create trigger cp_track after insert or update or delete on public.members for each row execute function public.cp_track_members();

-- Solo se auditan los votos puestos o retirados por la Mesa. Los propios ya están en el voto nominal.
create or replace function public.cp_track_votes() returns trigger language plpgsql security definer set search_path = public as $$
declare v votes := case when tg_op = 'DELETE' then old else new end; s int; c text;
begin
  select seat_number into s from members where id = v.member_id;
  select code into c from motions where id = v.motion_id and status = 'open';
  if s is null or c is null then return null; end if;
  if tg_op = 'DELETE' then perform cp_audit(v.session_id, 'voto_retirado_por_mesa', jsonb_build_object('expediente', c, 'curul', s));
  elsif new.via = 'mesa' then perform cp_audit(v.session_id, 'voto_puesto_por_mesa', jsonb_build_object('expediente', c, 'curul', s, 'voto', new.choice)); end if;
  return null;
end $$;
drop trigger if exists cp_track on public.votes;
create trigger cp_track after insert or update or delete on public.votes for each row execute function public.cp_track_votes();

create or replace function public.cp_track_sessions() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.ended_at is not null and old.ended_at is null then perform cp_audit(new.id, 'sesion_terminada', '{}');
  elsif new.recess_at is not null and old.recess_at is null then perform cp_audit(new.id, 'receso_iniciado', jsonb_build_object('motivo', new.recess_reason, 'hasta', new.recess_until));
  elsif new.recess_at is null and old.recess_at is not null then perform cp_audit(new.id, 'receso_terminado', '{}');
  elsif new.recess_until is distinct from old.recess_until then perform cp_audit(new.id, 'receso_modificado', jsonb_build_object('hasta', new.recess_until));
  elsif (new.title, new.chamber_name, new.quorum_required, new.auto_attendance, new.access_mode, new.single_device, new.public_mode)
    is distinct from (old.title, old.chamber_name, old.quorum_required, old.auto_attendance, old.access_mode, old.single_device, old.public_mode) then
    perform cp_audit(new.id, 'sesion_configurada', jsonb_build_object('titulo', new.title, 'quorum', new.quorum_required, 'asistencia_automatica', new.auto_attendance, 'acceso', new.access_mode, 'un_telefono', new.single_device, 'vista_publica', new.public_mode));
  end if;
  return null;
end $$;
drop trigger if exists cp_track on public.sessions;
create trigger cp_track after update on public.sessions for each row execute function public.cp_track_sessions();

-- 14) SECRETARÍA --------------------------------------------------------------
-- Devuelve la sala y fija quién actúa. p_secretary = true admite ambas claves.
create or replace function public.cp_mesa(p_session_code text, p_key text, p_secretary boolean) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid := cp_auth(p_session_code, p_key);
begin
  perform set_config('cp.actor', 'Presidencia', true);
  if v is null and p_secretary then
    select s.id into v from sessions s join session_secrets k on k.session_id = s.id
      where s.code = upper(trim(p_session_code)) and k.secretary_key_hash = crypt(trim(coalesce(p_key, '')), k.secretary_key_hash);
    if v is not null then perform set_config('cp.actor', 'Secretaría', true); end if;
  end if;
  return v;
end $$;

create or replace function public.presidency_set_secretary_key(p_session_code text, p_presidency_key text, p_secretary_key text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  if p_secretary_key is not null and length(trim(p_secretary_key)) < 10 then return cp_fail('KEY_TOO_SHORT'); end if;
  if trim(p_secretary_key) = trim(p_presidency_key) then return cp_fail('INVALID_DATA'); end if;
  update session_secrets set secretary_key_hash = case when p_secretary_key is not null then crypt(trim(p_secretary_key), gen_salt('bf')) end where session_id = v;
  perform cp_audit(v, case when p_secretary_key is null then 'secretaria_revocada' else 'secretaria_autorizada' end, '{}');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mesa_verify(p_session_code text, p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if cp_mesa(p_session_code, p_key, true) is null then return cp_fail('UNAUTHORIZED'); end if;
  return jsonb_build_object('ok', true, 'role', case when cp_actor() = 'Secretaría' then 'secretaria' else 'presidencia' end);
end $$;

-- 15) SALA, ASISTENCIA Y ACCESO -----------------------------------------------
create or replace function public.session_snapshot(p_session_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s sessions;
begin
  select * into s from sessions where code = upper(trim(p_session_code));
  if not found then return cp_fail('SESSION_NOT_FOUND'); end if;
  return jsonb_build_object('ok', true, 'now', clock_timestamp(), 'session', to_jsonb(s),
    'members', coalesce((select jsonb_agg(to_jsonb(m) order by m.seat_number) from members m where m.session_id = s.id), '[]'),
    'motions', coalesce((select jsonb_agg((to_jsonb(q) - 'history_snapshot' - 'full_text') || jsonb_build_object('has_text', q.full_text <> '') order by q.sort_order, q.created_at) from motions q where q.session_id = s.id), '[]'),
    'votes', coalesce((select jsonb_agg(to_jsonb(v)) from votes v join motions q on q.id = v.motion_id and q.round = v.round where v.session_id = s.id and v.motion_id = s.active_motion_id), '[]'),
    'speeches', coalesce((select jsonb_agg(to_jsonb(x) order by x.position, x.requested_at) from speech_requests x where x.session_id = s.id and x.status in ('waiting', 'speaking')), '[]'),
    'minutes', coalesce((select jsonb_agg(jsonb_build_object('number', a.number, 'code', a.code, 'issuedAt', a.issued_at) order by a.issued_at desc) from minutes a where a.session_id = s.id), '[]'),
    'messages', coalesce((select jsonb_agg(to_jsonb(g) - 'session_id' - 'hidden' order by g.sent_at desc) from (select * from room_messages where session_id = s.id and not hidden order by sent_at desc limit 10) g), '[]'));
end $$;

-- El texto completo se pide aparte para no enviarlo en cada actualización.
create or replace function public.motion_text(p_motion_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('ok', true, 'text', full_text, 'documentUrl', document_url) from motions where id = p_motion_id), cp_fail('MOTION_NOT_FOUND'))
$$;

create or replace function public.presidency_update_session(p_session_code text, p_presidency_key text, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); a uuid;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  if p_patch ? 'activeMotionId' then
    if cp_voting(v) then return cp_fail('VOTING_OPEN'); end if;
    a := (p_patch->>'activeMotionId')::uuid;
    if a is not null and not exists (select 1 from motions where id = a and session_id = v) then return cp_fail('MOTION_NOT_FOUND'); end if;
    update sessions set active_motion_id = a where id = v;
  end if;
  update sessions set title = coalesce(nullif(trim(p_patch->>'title'), ''), title), chamber_name = coalesce(nullif(trim(p_patch->>'chamberName'), ''), chamber_name),
    quorum_required = greatest(coalesce((p_patch->>'quorumRequired')::int, quorum_required), 0),
    auto_attendance = coalesce((p_patch->>'autoAttendance')::boolean, auto_attendance), access_mode = coalesce(p_patch->>'accessMode', access_mode),
    single_device = coalesce((p_patch->>'singleDevice')::boolean, single_device), public_mode = coalesce(p_patch->>'publicMode', public_mode) where id = v;
  return cp_done(v);
exception when check_violation or invalid_text_representation then return cp_fail('INVALID_DATA');
end $$;

-- Quien ya emitió un voto secreto no puede salir hasta el cierre: su voto no se puede identificar para restarlo.
create or replace function public.cp_secret_voter(p_member uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from votes x join motions m on m.id = x.motion_id and m.round = x.round where x.member_id = p_member and m.status = 'open' and m.secret)
$$;

create or replace function public.presidency_set_attendance(p_session_code text, p_presidency_key text, p_member_id uuid, p_attendance text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, true);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  perform 1 from members where id = p_member_id and session_id = v for update;  -- espera un voto que esté entrando
  if p_attendance = 'absent' and cp_secret_voter(p_member_id) then return cp_fail('SECRET_VOTE_CAST'); end if;
  if p_attendance = 'absent' then update speech_requests set status = 'withdrawn', ended_at = clock_timestamp() where member_id = p_member_id and session_id = v and status in ('waiting', 'speaking'); end if;
  update members set attendance = p_attendance where id = p_member_id and session_id = v;
  return cp_done(v);
exception when check_violation then return cp_fail('INVALID_DATA');
end $$;

create or replace function public.mesa_attendance_log(p_session_code text, p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_key, true);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  return jsonb_build_object('ok', true, 'log', coalesce((select jsonb_agg(jsonb_build_object('memberId', member_id, 'fullName', full_name, 'seatNumber', seat_number, 'faction', faction, 'event', event, 'actor', actor, 'at', at) order by id) from attendance_log where session_id = v), '[]'));
end $$;

-- Reconoce al miembro por su token y deja registrado quién actúa.
create or replace function public.cp_delegate(p_session_code text, p_member_id uuid, p_token uuid) returns members
language plpgsql security definer set search_path = public as $$
declare b members;
begin
  select x.* into b from members x join sessions s on s.id = x.session_id join member_credentials c on c.member_id = x.id
    where s.code = upper(trim(p_session_code)) and x.id = p_member_id and c.token = p_token;
  if b.id is not null then perform set_config('cp.actor', 'Curul ' || b.seat_number, true); end if;
  return b;
end $$;

-- Entrega el acceso y, si la sala lo tiene activo, registra la entrada.
create or replace function public.cp_enter(p_member uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare m members; s sessions; t uuid; d timestamptz;
begin
  select * into m from members where id = p_member; select * into s from sessions where id = m.session_id;
  select token, device_at into t, d from member_credentials where member_id = m.id for update;
  perform set_config('cp.actor', 'Curul ' || m.seat_number, true);
  -- Un teléfono por curul: el acceso nuevo invalida el anterior.
  if s.single_device and s.ended_at is null then
    t := gen_random_uuid();
    if d is not null then perform cp_audit(s.id, 'telefono_reemplazado', jsonb_build_object('curul', m.seat_number, 'nombre', m.full_name)); end if;
    perform cp_pulse(s.id);
  end if;
  update member_credentials set token = t, device_at = clock_timestamp() where member_id = m.id;
  if s.ended_at is null and s.auto_attendance and m.attendance <> 'present' then
    update members set attendance = 'present' where id = m.id returning * into m;
    perform cp_done(s.id);
  end if;
  return jsonb_build_object('ok', true, 'token', t, 'member', jsonb_build_object('id', m.id, 'seatNumber', m.seat_number, 'fullName', m.full_name,
    'faction', m.faction, 'factionColor', m.faction_color, 'role', m.role, 'attendance', m.attendance));
end $$;

create or replace function public.authenticate_delegate(p_session_code text, p_seat_number integer, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s sessions; m members; c member_credentials; t timestamptz := clock_timestamp();
begin
  select * into s from sessions where code = upper(trim(p_session_code));
  if not found then return cp_fail('SESSION_NOT_FOUND'); end if;
  if s.access_mode = 'email' then return cp_fail('EMAIL_REQUIRED'); end if;
  select * into m from members where session_id = s.id and seat_number = p_seat_number;
  if not found then return cp_fail('MEMBER_NOT_FOUND'); end if;
  select * into c from member_credentials where member_id = m.id for update;
  if not found or c.pin_hash is null then return cp_fail('PIN_INVALID'); end if;
  if c.locked_until > t then return cp_fail('PIN_LOCKED'); end if;
  if c.pin_hash <> crypt(trim(p_pin), c.pin_hash) then
    update member_credentials set fails = case when c.fails >= 4 then 0 else c.fails + 1 end,
      locked_until = case when c.fails >= 4 then t + interval '1 minute' end where member_id = m.id;
    return cp_fail('PIN_INVALID');
  end if;
  update member_credentials set fails = 0, locked_until = null where member_id = m.id;
  return cp_enter(m.id);
end $$;

-- Correo institucional: Supabase Auth ya comprobó que la persona controla ese correo.
create or replace function public.delegate_login_email(p_session_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_mail text := lower(trim(coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'email', ''))); s sessions; v_member uuid;
begin
  if v_mail = '' then return cp_fail('EMAIL_NOT_SIGNED_IN'); end if;
  select * into s from sessions where code = upper(trim(p_session_code));
  if not found then return cp_fail('SESSION_NOT_FOUND'); end if;
  if s.access_mode = 'pin' then return cp_fail('EMAIL_DISABLED'); end if;
  select m.id into v_member from members m join member_credentials c on c.member_id = m.id where m.session_id = s.id and c.email = v_mail;
  if v_member is null then return cp_fail('EMAIL_NOT_LISTED'); end if;
  return cp_enter(v_member);
end $$;

create or replace function public.presidency_set_emails(p_session_code text, p_presidency_key text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); r jsonb; e text;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    e := nullif(lower(trim(r->>'email')), '');
    if e is not null and e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception check_violation; end if;
    if e is not null and exists (select 1 from member_credentials c join members m on m.id = c.member_id where m.session_id = v and c.email = e and m.id <> (r->>'id')::uuid) then raise exception unique_violation; end if;
    insert into member_credentials as c (member_id, email) select id, e from members where id = (r->>'id')::uuid and session_id = v
      on conflict (member_id) do update set token = case when c.email is distinct from excluded.email then gen_random_uuid() else c.token end, email = excluded.email;
  end loop;
  return cp_done(v);
exception when unique_violation then return cp_fail('DUPLICATE_EMAIL');
  when check_violation or invalid_text_representation then return cp_fail('INVALID_DATA');
end $$;

create or replace function public.presidency_emails(p_session_code text, p_presidency_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  return jsonb_build_object('ok', true, 'emails', coalesce((select jsonb_object_agg(c.member_id, c.email) from member_credentials c join members m on m.id = c.member_id where m.session_id = v and c.email is not null), '{}'));
end $$;

create or replace function public.presidency_pins(p_session_code text, p_presidency_key text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare v uuid := cp_auth(p_session_code, p_presidency_key);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  return jsonb_build_object('ok', true, 'pins', coalesce((select jsonb_object_agg(c.member_id, pgp_sym_decrypt(decode(c.pin_encrypted, 'base64'), trim(p_presidency_key)))
    from member_credentials c join members m on m.id = c.member_id where m.session_id = v and c.pin_encrypted is not null), '{}'));
exception when others then return jsonb_build_object('ok', true, 'pins', '{}'::jsonb);
end $$;

-- p_present: true = volver a entrar, false = registrar salida
create or replace function public.delegate_presence(p_session_code text, p_member_id uuid, p_token uuid, p_present boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b members := cp_delegate(p_session_code, p_member_id, p_token);
begin
  if b.id is null then return cp_fail('TOKEN_INVALID'); end if;
  if p_present and not (select auto_attendance from sessions where id = b.session_id) then return cp_fail('ATTENDANCE_BY_MESA'); end if;
  perform 1 from members where id = b.id for update;
  if not p_present and cp_secret_voter(b.id) then return cp_fail('SECRET_VOTE_CAST'); end if;
  if not p_present then update speech_requests set status = 'withdrawn', ended_at = clock_timestamp() where member_id = b.id and status in ('waiting', 'speaking'); end if;
  update members set attendance = case when p_present then 'present' else 'absent' end where id = b.id;
  return cp_done(b.session_id);
end $$;

-- 16) INICIATIVAS, TEXTOS Y ENMIENDAS -----------------------------------------
create or replace function public.presidency_save_motions(p_session_code text, p_presidency_key text, p_rows jsonb, p_replace boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  if exists (select 1 from jsonb_array_elements(p_rows) x join motions m on m.id = (x->>'id')::uuid where m.session_id <> v) then return cp_fail('INVALID_DATA'); end if;
  if exists (select 1 from jsonb_array_elements(p_rows) x where x->>'motionType' = 'Votación en bloque' and not exists (select 1 from motions m where m.id = (x->>'id')::uuid and m.motion_type = 'Votación en bloque')) then return cp_fail('INVALID_DATA'); end if;
  if p_replace then
    if cp_voting(v) then return cp_fail('VOTING_OPEN'); end if;
    -- Lo votado forma parte del acta: para empezar de cero se crea otra sala.
    if exists (select 1 from motions where session_id = v and history <> '[]' and not is_test) then return cp_fail('HISTORY_LOCKED'); end if;
    update sessions set active_motion_id = null where id = v;
    delete from motions where session_id = v;
  end if;
  -- Una clave ausente en la fila conserva el valor que ya había.
  insert into motions as m (id, session_id, code, motion_type, title, description, majority_rule, sort_order, timer_seconds, secret, parent_id, full_text, document_url)
    select (x->>'id')::uuid, v, trim(x->>'code'), x->>'motionType', trim(x->>'title'), coalesce(x->>'description', ''), x->>'majorityRule', (x->>'sortOrder')::int, (x->>'timerSeconds')::int,
      case when x ? 'secret' then (x->>'secret')::boolean else coalesce(o.secret, false) end, case when x ? 'parentId' then (x->>'parentId')::uuid else o.parent_id end,
      case when x ? 'fullText' then coalesce(x->>'fullText', '') else coalesce(o.full_text, '') end, case when x ? 'documentUrl' then nullif(trim(x->>'documentUrl'), '') else o.document_url end
    from jsonb_array_elements(p_rows) x left join motions o on o.id = (x->>'id')::uuid
  on conflict (id) do update set sort_order = excluded.sort_order,
    code = excluded.code, motion_type = excluded.motion_type, title = excluded.title, description = excluded.description, majority_rule = excluded.majority_rule,
    timer_seconds = excluded.timer_seconds, secret = excluded.secret, parent_id = excluded.parent_id, full_text = excluded.full_text, document_url = excluded.document_url
    where m.status = 'pending' and m.history = '[]' and m.block_id is null and m.motion_type <> 'Votación en bloque' and not m.is_test;
  update motions m set sort_order = (x->>'sortOrder')::int from jsonb_array_elements(p_rows) x where m.id = (x->>'id')::uuid and m.sort_order <> (x->>'sortOrder')::int;
  -- Una enmienda depende de un proyecto de esta misma sala, aún sin votar, y de un solo nivel.
  if exists (select 1 from jsonb_array_elements(p_rows) x join motions m on m.id = (x->>'id')::uuid left join motions p on p.id = m.parent_id
    where m.status = 'pending' and m.history = '[]' and ((m.motion_type = 'Enmienda') <> (m.parent_id is not null)
      or (m.parent_id is not null and (p.session_id <> v or p.parent_id is not null or p.block_id is not null or p.is_test or p.motion_type = 'Votación en bloque' or p.status <> 'pending' or p.history <> '[]')))) then raise exception 'cp_amendment'; end if;
  return cp_done(v);
exception when check_violation or not_null_violation or invalid_text_representation or foreign_key_violation then return cp_fail('INVALID_DATA');
  when raise_exception then if sqlerrm = 'cp_amendment' then return cp_fail('INVALID_AMENDMENT'); else raise; end if;
end $$;

create or replace function public.presidency_delete_motion(p_session_code text, p_presidency_key text, p_motion_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  if exists (select 1 from motions where parent_id = p_motion_id and session_id = v) then return cp_fail('HAS_AMENDMENTS'); end if;
  if exists (select 1 from motions where id = p_motion_id and session_id = v and block_id is not null) then return cp_fail('IN_BLOCK'); end if;
  delete from motions where id = p_motion_id and session_id = v and status = 'pending' and history = '[]';
  if not found then return cp_fail('MOTION_LOCKED'); end if;
  update sessions set active_motion_id = null where id = v and active_motion_id = p_motion_id;
  return cp_done(v);
end $$;

-- 17) VOTACIÓN NOMINAL Y SECRETA ----------------------------------------------
create or replace function public.presidency_open_voting(p_session_code text, p_presidency_key text, p_motion_id uuid, p_seconds integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); m motions; t timestamptz;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  perform 1 from sessions where id = v for update;
  if cp_voting(v) then return cp_fail('VOTING_OPEN'); end if;
  select * into m from motions where id = p_motion_id and session_id = v for update;
  if not found then return cp_fail('MOTION_NOT_FOUND'); end if;
  if m.status <> 'pending' then return cp_fail('MOTION_LOCKED'); end if;
  if (select recess_at from sessions where id = v) is not null then return cp_fail('RECESS'); end if;
  if m.block_id is not null then return cp_fail('IN_BLOCK'); end if;
  if exists (select 1 from motions e where e.status <> 'declared' and (e.parent_id = m.id or e.parent_id in (select id from motions where block_id = m.id))) then return cp_fail('AMENDMENTS_PENDING'); end if;
  if not m.is_test and (select count(*) filter (where attendance = 'present') from members where session_id = v) < cp_quorum(v) then return cp_fail('NO_QUORUM'); end if;
  t := clock_timestamp();
  delete from votes where motion_id = m.id and round = m.round;
  delete from secret_tally where motion_id = m.id and round = m.round;
  if m.secret then insert into secret_tally (motion_id, round) values (m.id, m.round); end if;
  update motions set status = 'open', opened_at = t, closed_at = null, declared_result = null, declared_at = null, timer_seconds = p_seconds,
    closes_at = case when coalesce(p_seconds, 0) > 0 then t + make_interval(secs => p_seconds) end where id = m.id;
  update sessions set active_motion_id = m.id where id = v;
  return cp_done(v);
end $$;

create or replace function public.presidency_close_voting(p_session_code text, p_presidency_key text, p_motion_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); m motions; t timestamptz; f int; c int; a int; tot int; pres int; need int; q int; res text; roll jsonb;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  select * into m from motions where id = p_motion_id and session_id = v for update;
  if not found or m.status <> 'open' then return cp_fail('VOTING_CLOSED'); end if;
  t := clock_timestamp(); q := cp_quorum(v);
  select count(*), count(*) filter (where b.attendance = 'present'), count(*) filter (where b.attendance = 'present' and x.choice = 'favor'),
    count(*) filter (where b.attendance = 'present' and x.choice = 'contra'), count(*) filter (where b.attendance = 'present' and x.choice = 'abstencion'),
    coalesce(jsonb_agg(jsonb_build_object('memberId', b.id, 'seatNumber', b.seat_number, 'fullName', b.full_name, 'faction', b.faction, 'factionColor', b.faction_color,
      'role', b.role, 'attendance', b.attendance, 'voted', b.attendance = 'present' and x.id is not null,
      'choice', case when b.attendance = 'present' then x.choice end, 'via', case when b.attendance = 'present' then x.via end) order by b.seat_number), '[]')
    into tot, pres, f, c, a, roll
    from members b left join votes x on x.member_id = b.id and x.motion_id = m.id and x.round = m.round where b.session_id = v;
  if m.secret then select favor, contra, abstencion into f, c, a from secret_tally where motion_id = m.id and round = m.round; end if;
  need := case m.majority_rule when 'simple' then c + 1 when 'absoluta' then tot / 2 + 1 else (tot * 2 + 2) / 3 end;
  res := case when f >= need then 'APROBADO' when m.majority_rule = 'simple' and f = c then 'EMPATE' else 'RECHAZADO' end;
  update motions set status = 'closed', closed_at = t, history = history || jsonb_build_array(jsonb_build_object(
    'id', 'hist-' || m.id || '-r' || m.round, 'motionId', m.id, 'parentId', m.parent_id, 'secret', m.secret, 'isTest', m.is_test,
    'blockItems', (select jsonb_agg(jsonb_build_object('code', i.code, 'title', i.title) order by i.sort_order) from motions i where i.block_id = m.id), 'code', m.code, 'motionType', m.motion_type, 'title', m.title, 'description', m.description,
    'majorityRule', m.majority_rule, 'round', m.round, 'result', res, 'openedAt', m.opened_at, 'closedAt', t, 'declaredAt', null, 'totalMembers', tot, 'presentCount', pres,
    'absentCount', tot - pres, 'quorumRequired', q, 'hadQuorum', pres >= q, 'favorCount', f, 'contraCount', c, 'abstencionCount', a,
    'unvotedPresentCount', pres - f - c - a, 'requiredVotes', need, 'nominalVotes', roll)) where id = m.id;
  return cp_done(v) || jsonb_build_object('result', res);
end $$;

create or replace function public.presidency_cancel_voting(p_session_code text, p_presidency_key text, p_motion_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  update motions set status = 'pending', opened_at = null, closes_at = null where id = p_motion_id and session_id = v and status = 'open';
  if not found then return cp_fail('VOTING_CLOSED'); end if;
  delete from votes x using motions m where m.id = x.motion_id and x.round = m.round and m.id = p_motion_id;
  delete from secret_tally x using motions m where m.id = x.motion_id and x.round = m.round and m.id = p_motion_id;
  return cp_done(v);
end $$;

create or replace function public.presidency_cast_votes(p_session_code text, p_presidency_key text, p_motion_id uuid, p_member_ids uuid[], p_choice text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); m motions;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  select * into m from motions where id = p_motion_id and session_id = v for share;
  if not found or m.status <> 'open' or m.closes_at < clock_timestamp() then return cp_fail('VOTING_CLOSED'); end if;
  if m.secret then return cp_fail('SECRET_NO_PROXY'); end if;
  if p_choice is null then
    -- La Mesa solo retira votos que ella misma registró: nunca el voto que un miembro emitió desde su celular.
    delete from votes where motion_id = m.id and round = m.round and member_id = any(p_member_ids) and via = 'mesa';
  else
    insert into votes (session_id, motion_id, member_id, round, choice, via)
      select v, m.id, b.id, m.round, p_choice, 'mesa' from members b where b.session_id = v and b.attendance = 'present' and b.id = any(p_member_ids)
    on conflict (motion_id, member_id, round) do update set choice = excluded.choice, via = 'mesa', cast_at = clock_timestamp()
      where votes.via = 'mesa';
  end if;
  return cp_done(v);
exception when check_violation then return cp_fail('INVALID_DATA');
end $$;

create or replace function public.cast_delegate_vote(p_session_code text, p_member_id uuid, p_token uuid, p_motion_id uuid, p_choice text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b members := cp_delegate(p_session_code, p_member_id, p_token); m motions;
begin
  if b.id is null then return cp_fail('TOKEN_INVALID'); end if;
  if p_choice is null or p_choice not in ('favor', 'contra', 'abstencion') then return cp_fail('INVALID_DATA'); end if;
  select * into m from motions where id = p_motion_id and session_id = b.session_id for share;
  if not found or m.status <> 'open' or m.closes_at < clock_timestamp() then return cp_fail('VOTING_CLOSED'); end if;
  -- Se vuelve a leer con bloqueo: pudo registrar su salida en este mismo instante.
  select * into b from members where id = b.id for share;
  if b.attendance <> 'present' then return cp_fail('MEMBER_ABSENT'); end if;
  if m.secret then
    insert into votes (session_id, motion_id, member_id, round, choice, via) values (b.session_id, m.id, b.id, m.round, null, 'curul') on conflict (motion_id, member_id, round) do nothing;
    if not found then return cp_fail('SECRET_ALREADY_CAST'); end if;
    update secret_tally set favor = favor + (p_choice = 'favor')::int, contra = contra + (p_choice = 'contra')::int, abstencion = abstencion + (p_choice = 'abstencion')::int
      where motion_id = m.id and round = m.round;
  else
    insert into votes (session_id, motion_id, member_id, round, choice, via) values (b.session_id, m.id, b.id, m.round, p_choice, 'curul')
    on conflict (motion_id, member_id, round) do update set choice = excluded.choice, via = 'curul', cast_at = clock_timestamp();
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- 18) USO DE LA PALABRA -------------------------------------------------------
create or replace function public.cp_queue(p_member members) returns text language plpgsql security definer set search_path = public as $$
begin
  if p_member.attendance <> 'present' then return 'MEMBER_ABSENT'; end if;
  insert into speech_requests (session_id, member_id, motion_id, position) select p_member.session_id, p_member.id, s.active_motion_id,
    coalesce((select max(position) from speech_requests where session_id = s.id), 0) + 1 from sessions s where s.id = p_member.session_id;
  return null;
exception when unique_violation then return 'ALREADY_IN_QUEUE';
end $$;

create or replace function public.delegate_floor(p_session_code text, p_member_id uuid, p_token uuid, p_action text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b members := cp_delegate(p_session_code, p_member_id, p_token); e text;
begin
  if b.id is null then return cp_fail('TOKEN_INVALID'); end if;
  if p_action = 'request' then
    e := cp_queue(b); if e is not null then return cp_fail(e); end if;
  elsif p_action = 'withdraw' then
    update speech_requests set status = case when status = 'speaking' then 'done' else 'withdrawn' end, ended_at = clock_timestamp() where member_id = b.id and status in ('waiting', 'speaking');
  else return cp_fail('INVALID_DATA'); end if;
  return cp_done(b.session_id);
end $$;

-- p_action: add (p_member_id) · give (p_request_id, p_seconds) · extend (p_seconds) · end · remove (p_request_id) · up (p_request_id) · clear
create or replace function public.presidency_floor(p_session_code text, p_presidency_key text, p_action text, p_request_id uuid default null, p_member_id uuid default null, p_seconds integer default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); b members; e text; t timestamptz := clock_timestamp(); r speech_requests; o speech_requests;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  if p_action = 'add' then
    select * into b from members where id = p_member_id and session_id = v;
    if not found then return cp_fail('MEMBER_NOT_FOUND'); end if;
    e := cp_queue(b); if e is not null then return cp_fail(e); end if;
  elsif p_action = 'give' then
    if (select recess_at from sessions where id = v) is not null then return cp_fail('RECESS'); end if;
    if not exists (select 1 from speech_requests where id = p_request_id and session_id = v and status = 'waiting') then return cp_fail('REQUEST_NOT_FOUND'); end if;
    update speech_requests set status = 'done', ended_at = t where session_id = v and status = 'speaking';
    update speech_requests set status = 'speaking', started_at = t, ends_at = case when coalesce(p_seconds, 0) > 0 then t + make_interval(secs => p_seconds) end where id = p_request_id;
  elsif p_action = 'extend' then
    update speech_requests set ends_at = greatest(ends_at, t) + make_interval(secs => greatest(coalesce(p_seconds, 0), 0)) where session_id = v and status = 'speaking' and ends_at is not null;
  elsif p_action = 'end' then update speech_requests set status = 'done', ended_at = t where session_id = v and status = 'speaking';
  elsif p_action = 'remove' then update speech_requests set status = 'withdrawn', ended_at = t where id = p_request_id and session_id = v and status = 'waiting';
  elsif p_action = 'clear' then update speech_requests set status = 'withdrawn', ended_at = t where session_id = v and status = 'waiting';
  elsif p_action = 'up' then
    select * into r from speech_requests where id = p_request_id and session_id = v and status = 'waiting';
    select * into o from speech_requests where session_id = v and status = 'waiting' and position < r.position order by position desc limit 1;
    if o.id is not null then update speech_requests set position = case when id = r.id then o.position else r.position end where id in (r.id, o.id); end if;
  else return cp_fail('INVALID_DATA'); end if;
  return cp_done(v);
end $$;

-- 19) AUDITORÍA, ACTA Y CIERRE DE SESIÓN --------------------------------------
create or replace function public.mesa_audit(p_session_code text, p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_key, true); good boolean;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  select coalesce(bool_and(prev_hash = coalesce(p, '') and hash = encode(sha256(convert_to(concat_ws('|', prev_hash, extract(epoch from at)::text, actor, action, detail::text), 'UTF8')), 'hex')), true) into good
    from (select *, lag(hash) over (order by id) p from audit_log where session_id = v) x;
  return jsonb_build_object('ok', true, 'intact', good, 'entries', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'at', at, 'actor', actor, 'action', action, 'detail', detail) order by id desc) from audit_log where session_id = v), '[]'));
end $$;

create or replace function public.presidency_end_session(p_session_code text, p_presidency_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  if exists (select 1 from motions where session_id = v and not is_test and status in ('open', 'closed')) then return cp_fail('PENDING_RESULTS'); end if;
  delete from motions where session_id = v and is_test;
  update speech_requests set status = case when status = 'speaking' then 'done' else 'withdrawn' end, ended_at = clock_timestamp() where session_id = v and status in ('waiting', 'speaking');
  update sessions set recess_at = null, recess_until = null where id = v and recess_at is not null;
  update sessions set ended_at = clock_timestamp(), active_motion_id = null, updated_at = clock_timestamp() where id = v;
  return jsonb_build_object('ok', true);
end $$;

-- El acta se arma aquí, se guarda y no se puede modificar. Se emite con la sesión terminada.
create or replace function public.mesa_issue_minutes(p_session_code text, p_key text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid := cp_mesa(p_session_code, p_key, true); s sessions; c jsonb; n text; k text; h text; t timestamptz := clock_timestamp();
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  select * into s from sessions where id = v;
  if s.ended_at is null then return cp_fail('SESSION_NOT_ENDED'); end if;
  perform pg_advisory_xact_lock(740031);
  n := 'ACTA-' || to_char(t, 'YYYY') || '-' || lpad(((select count(*) from minutes where number like 'ACTA-' || to_char(t, 'YYYY') || '-%') + 1)::text, 4, '0');
  k := upper(encode(gen_random_bytes(6), 'hex'));
  c := jsonb_build_object('number', n, 'code', k, 'issuedAt', t, 'issuedBy', cp_actor(),
    'session', jsonb_build_object('code', s.code, 'title', s.title, 'chamberName', s.chamber_name, 'startedAt', s.started_at, 'endedAt', s.ended_at, 'quorumRequired', cp_quorum(v)),
    'members', coalesce((select jsonb_agg(jsonb_build_object('seatNumber', m.seat_number, 'fullName', m.full_name, 'faction', m.faction, 'role', m.role, 'attendance', m.attendance,
      'firstEntry', (select min(at) from attendance_log l where l.session_id = v and l.member_id = m.id and event = 'entrada'),
      'lastExit', (select max(at) from attendance_log l where l.session_id = v and l.member_id = m.id and event = 'salida')) order by m.seat_number) from members m where m.session_id = v), '[]'),
    'votings', coalesce((select jsonb_agg(e order by e->>'closedAt') from motions m, jsonb_array_elements(m.history) e where m.session_id = v and not m.is_test and e->>'blockId' is null), '[]'),
    'recesses', coalesce((select jsonb_agg(jsonb_build_object('event', action, 'at', at, 'reason', detail->>'motivo') order by id) from audit_log where session_id = v and action in ('receso_iniciado', 'receso_terminado')), '[]'),
    'speeches', coalesce((select jsonb_agg(jsonb_build_object('seatNumber', m.seat_number, 'fullName', m.full_name, 'motionCode', q.code, 'startedAt', x.started_at, 'endedAt', x.ended_at) order by x.started_at)
      from speech_requests x join members m on m.id = x.member_id left join motions q on q.id = x.motion_id where x.session_id = v and x.status = 'done'), '[]'));
  h := encode(sha256(convert_to(c::text, 'UTF8')), 'hex');
  insert into minutes (session_id, number, code, content, hash, issued_by, issued_at) values (v, n, k, c, h, cp_actor(), t);
  perform cp_audit(v, 'acta_emitida', jsonb_build_object('numero', n, 'codigo', k));
  return jsonb_build_object('ok', true, 'number', n, 'code', k, 'hash', h, 'content', c);
end $$;

-- Verificación pública: quien tenga el código puede comparar el PDF con el original.
create or replace function public.verify_minutes(p_code text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('ok', true, 'valid', hash = encode(sha256(convert_to(content::text, 'UTF8')), 'hex'), 'hash', hash, 'content', content)
    from minutes where code = upper(trim(p_code))), cp_fail('MINUTES_NOT_FOUND'))
$$;

-- 20) VERSIÓN 4 ---------------------------------------------------------------
-- 20.1 Aviso de cambios: se ejecuta al final de cada operación para no bloquear votos.
create or replace function public.cp_pulse(p_session uuid) returns void language sql security definer set search_path = public as $$
  insert into room_pulse as p (session_id) values (p_session) on conflict (session_id) do update set rev = p.rev + 1
$$;
create or replace function public.cp_pulse_row() returns trigger language plpgsql security definer set search_path = public as $$
declare r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end); v uuid; k text;
begin
  v := coalesce(r->>'session_id', r->>'id')::uuid; k := txid_current()::text || v::text;
  if current_setting('cp.pulsed', true) is distinct from k then perform set_config('cp.pulsed', k, true); perform cp_pulse(v); end if;
  return null;
end $$;
-- (los disparadores que la usan se crean al final del script)

-- 20.2 Código público, distinto del código de sala
create or replace function public.cp_new_public_code() returns trigger language plpgsql set search_path = public, extensions as $$
begin new.public_code := coalesce(new.public_code, 'PUB-' || upper(encode(gen_random_bytes(5), 'hex'))); return new; end $$;
drop trigger if exists cp_public_code on public.sessions;
create trigger cp_public_code before insert on public.sessions for each row execute function public.cp_new_public_code();
alter table public.sessions disable trigger cp_ended;
update public.sessions set public_code = 'PUB-' || upper(encode(gen_random_bytes(5), 'hex')) where public_code is null;
alter table public.sessions enable trigger cp_ended;
create unique index if not exists sessions_public_code_idx on public.sessions(public_code);

-- 20.3 Recesos. p_action: start (p_seconds nulo = sin hora) · extend · end
create or replace function public.presidency_recess(p_session_code text, p_presidency_key text, p_action text, p_seconds integer default null, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); s sessions; t timestamptz := clock_timestamp();
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  select * into s from sessions where id = v for update;
  if p_action = 'start' then
    if cp_voting(v) then return cp_fail('VOTING_OPEN'); end if;
    if s.recess_at is not null then return cp_fail('RECESS'); end if;
    update speech_requests set status = 'done', ended_at = t where session_id = v and status = 'speaking';
    update sessions set recess_at = t, recess_until = case when coalesce(p_seconds, 0) > 0 then t + make_interval(secs => p_seconds) end, recess_reason = left(coalesce(trim(p_reason), ''), 140) where id = v;
  elsif s.recess_at is null then return cp_fail('NO_RECESS');
  elsif p_action = 'extend' then
    if coalesce(p_seconds, 0) <= 0 then return cp_fail('INVALID_DATA'); end if;
    update sessions set recess_until = greatest(coalesce(recess_until, t), t) + make_interval(secs => p_seconds) where id = v;
  elsif p_action = 'end' then update sessions set recess_at = null, recess_until = null, recess_reason = '' where id = v;
  else return cp_fail('INVALID_DATA'); end if;
  return cp_done(v);
end $$;

-- 20.4 Votación en bloque: un solo voto decide varias iniciativas.
-- Para deshacer un bloque sin votar se usa presidency_delete_motion con el id del bloque.
create or replace function public.presidency_create_block(p_session_code text, p_presidency_key text, p_title text, p_motion_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); n int; rules int; b uuid; x motions;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  perform 1 from motions where session_id = v and id = any(p_motion_ids) order by id for update;
  select count(*), count(distinct (majority_rule, secret)) into n, rules from motions
    where session_id = v and id = any(p_motion_ids) and status = 'pending' and history = '[]' and block_id is null and parent_id is null and not is_test and motion_type <> 'Votación en bloque';
  if n < 2 or n <> (select count(distinct i) from unnest(p_motion_ids) i) then return cp_fail('INVALID_BLOCK'); end if;
  if rules > 1 then return cp_fail('BLOCK_RULES_DIFFER'); end if;
  select * into x from motions where session_id = v and id = any(p_motion_ids) order by sort_order limit 1;
  insert into motions (session_id, code, motion_type, title, majority_rule, secret, sort_order)
    values (v, 'BLOQUE-' || ((select count(*) from audit_log where session_id = v and action = 'iniciativa_creada' and detail->>'expediente' like 'BLOQUE-%') + 1), 'Votación en bloque', coalesce(nullif(trim(p_title), ''), 'Votación en bloque'), x.majority_rule, x.secret, x.sort_order) returning id into b;
  update motions set block_id = b where session_id = v and id = any(p_motion_ids);
  return cp_done(v) || jsonb_build_object('id', b);
end $$;

-- Reemplaza la versión 2: al ratificar un bloque, cada iniciativa recibe el resultado.
create or replace function public.presidency_declare(p_session_code text, p_presidency_key text, p_motion_id uuid, p_action text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); m motions; i int; h jsonb; t timestamptz := clock_timestamp(); res text;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  select * into m from motions where id = p_motion_id and session_id = v for update;
  if not found or m.status <> 'closed' then return cp_fail('NOTHING_TO_DECLARE'); end if;
  if m.is_test then return cp_fail('TEST_VOTE'); end if;
  i := jsonb_array_length(m.history) - 1; h := m.history->i;
  if p_action = 'segunda_ronda' then
    if h->>'result' <> 'EMPATE' then return cp_fail('NOT_A_TIE'); end if;
    update motions set history = jsonb_set(m.history, array[i::text], h || jsonb_build_object('declaredAt', t)), status = 'pending', round = m.round + 1,
      opened_at = null, closes_at = null, closed_at = null where id = m.id;
  elsif p_action = 'ratificar' then
    res := case when h->>'result' = 'APROBADO' then 'APROBADO' else 'RECHAZADO' end;
    h := h || jsonb_build_object('declaredAt', t, 'result', res);
    update motions set history = jsonb_set(m.history, array[i::text], h), status = 'declared', declared_result = res, declared_at = t where id = m.id;
    update motions q set status = 'declared', declared_result = res, declared_at = t, opened_at = m.opened_at, closed_at = m.closed_at, round = m.round,
      history = jsonb_build_array((h - 'blockItems') || jsonb_build_object('id', 'hist-' || q.id || '-r' || m.round, 'motionId', q.id, 'code', q.code, 'motionType', q.motion_type, 'title', q.title,
        'description', q.description, 'blockId', m.id, 'blockCode', m.code)) where q.block_id = m.id;
  else return cp_fail('INVALID_DATA'); end if;
  return cp_done(v);
end $$;

-- 20.5 Votación de prueba: no exige quórum, no va al acta ni a las estadísticas, y se borra al terminar.
create or replace function public.presidency_start_test(p_session_code text, p_presidency_key text, p_seconds integer default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); b uuid; k jsonb;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  if cp_voting(v) then return cp_fail('VOTING_OPEN'); end if;
  if (select recess_at from sessions where id = v) is not null then return cp_fail('RECESS'); end if;
  update sessions s set test_return_id = s.active_motion_id where id = v and not exists (select 1 from motions where id = s.active_motion_id and is_test);
  delete from motions where session_id = v and is_test;
  insert into motions (session_id, code, motion_type, title, description, sort_order, is_test)
    values (v, 'PRUEBA', 'Moción de Orden', 'Votación de prueba', 'Sirve para comprobar los teléfonos. No tiene efecto y no queda en el acta.', 0, true) returning id into b;
  k := presidency_open_voting(p_session_code, p_presidency_key, b, p_seconds);
  return k || jsonb_build_object('id', b);
end $$;
create or replace function public.presidency_end_test(p_session_code text, p_presidency_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  if not exists (select 1 from motions where session_id = v and is_test) then return cp_fail('MOTION_NOT_FOUND'); end if;
  update sessions s set active_motion_id = (select id from motions where id = s.test_return_id), test_return_id = null where id = v;
  delete from motions where session_id = v and is_test;
  return cp_done(v);
end $$;

-- 20.6 Mensajes de la Presidencia a los celulares
create or replace function public.presidency_message(p_session_code text, p_presidency_key text, p_body text, p_urgent boolean default false, p_public boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  insert into room_messages (session_id, body, urgent, is_public) values (v, trim(p_body), coalesce(p_urgent, false), coalesce(p_public, false));
  perform cp_audit(v, 'mensaje_enviado', jsonb_build_object('texto', trim(p_body), 'urgente', coalesce(p_urgent, false)));
  return cp_done(v);
exception when check_violation or not_null_violation then return cp_fail('INVALID_MESSAGE');
end $$;
create or replace function public.presidency_hide_message(p_session_code text, p_presidency_key text, p_message_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false);
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  update room_messages set hidden = true where id = p_message_id and session_id = v;
  return cp_done(v);
end $$;

-- 20.7 Un teléfono por curul
create or replace function public.delegate_check(p_session_code text, p_member_id uuid, p_token uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if (cp_delegate(p_session_code, p_member_id, p_token)).id is null then return cp_fail('TOKEN_INVALID'); end if;
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.presidency_release_device(p_session_code text, p_presidency_key text, p_member_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); n text;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  update member_credentials c set token = gen_random_uuid(), device_at = null from members m where m.id = c.member_id and m.id = p_member_id and m.session_id = v returning m.full_name into n;
  if n is null then return cp_fail('MEMBER_NOT_FOUND'); end if;
  perform cp_audit(v, 'telefono_desconectado', jsonb_build_object('nombre', n));
  return cp_done(v);
end $$;

-- 20.8 Pantalla y página pública. Entrega solo lo que la Presidencia permite:
-- off = nada · totals = totales, sin nombres junto al voto · nominal = también quién votó qué
create or replace function public.public_view(p_public_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s sessions; m motions; nom boolean; live jsonb;
begin
  select * into s from sessions where public_code = upper(trim(p_public_code));
  if not found or s.public_mode = 'off' then return cp_fail('NOT_PUBLIC'); end if;
  nom := s.public_mode = 'nominal';
  select * into m from motions where id = s.active_motion_id;
  if m.id is not null and m.status = 'open' then
    select jsonb_build_object('cast', count(*), 'favor', case when not m.secret then count(*) filter (where x.choice = 'favor') end, 'contra', case when not m.secret then count(*) filter (where x.choice = 'contra') end,
      'abstencion', case when not m.secret then count(*) filter (where x.choice = 'abstencion') end) into live
      from votes x join members b on b.id = x.member_id and b.attendance = 'present' where x.motion_id = m.id and x.round = m.round;
  end if;
  return jsonb_build_object('ok', true, 'now', clock_timestamp(), 'pulseId', s.id, 'mode', s.public_mode,
    'session', jsonb_build_object('title', s.title, 'chamberName', s.chamber_name, 'startedAt', s.started_at, 'endedAt', s.ended_at, 'recessAt', s.recess_at, 'recessUntil', s.recess_until, 'recessReason', s.recess_reason),
    'quorum', (select jsonb_build_object('present', count(*) filter (where attendance = 'present'), 'total', count(*), 'required', cp_quorum(s.id)) from members where session_id = s.id),
    'seats', coalesce((select jsonb_agg(jsonb_build_object('seatNumber', b.seat_number, 'fullName', b.full_name, 'faction', b.faction, 'factionColor', b.faction_color, 'present', b.attendance = 'present',
        'voted', case when m.status = 'open' then x.id is not null and b.attendance = 'present' end, 'choice', case when nom and m.status = 'open' then x.choice end) order by b.seat_number)
      from members b left join votes x on x.member_id = b.id and x.motion_id = m.id and x.round = m.round where b.session_id = s.id), '[]'),
    'active', case when m.id is not null then jsonb_build_object('id', m.id, 'code', m.code, 'motionType', m.motion_type, 'title', m.title, 'description', m.description, 'majorityRule', m.majority_rule, 'round', m.round, 'status', m.status,
      'openedAt', m.opened_at, 'closesAt', m.closes_at, 'secret', m.secret, 'isTest', m.is_test, 'hasText', m.full_text <> '' or m.document_url is not null, 'live', live,
      'blockItems', (select jsonb_agg(jsonb_build_object('code', i.code, 'title', i.title) order by i.sort_order) from motions i where i.block_id = m.id)) end,
    'agenda', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'code', q.code, 'title', q.title, 'motionType', q.motion_type, 'status', q.status, 'result', q.declared_result) order by q.sort_order, q.created_at) from motions q where q.session_id = s.id and not q.is_test), '[]'),
    'results', coalesce((select jsonb_agg(case when nom then e else e - 'nominalVotes' end order by e->>'closedAt' desc) from motions q, jsonb_array_elements(q.history) e where q.session_id = s.id and (not q.is_test or q.id = s.active_motion_id) and e->>'blockId' is null), '[]'),
    'speaker', (select jsonb_build_object('seatNumber', b.seat_number, 'fullName', b.full_name, 'faction', b.faction, 'factionColor', b.faction_color, 'startedAt', r.started_at, 'endsAt', r.ends_at) from speech_requests r join members b on b.id = r.member_id where r.session_id = s.id and r.status = 'speaking'),
    'nextSpeakers', coalesce((select jsonb_agg(y.full_name order by y.position) from (select b.full_name, r.position from speech_requests r join members b on b.id = r.member_id where r.session_id = s.id and r.status = 'waiting' order by r.position limit 3) y), '[]'),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'body', g.body, 'urgent', g.urgent, 'sentAt', g.sent_at) order by g.sent_at desc) from room_messages g where g.session_id = s.id and g.is_public and not g.hidden), '[]'),
    'minutes', case when nom then coalesce((select jsonb_agg(jsonb_build_object('number', a.number, 'code', a.code) order by a.issued_at) from minutes a where a.session_id = s.id), '[]') else '[]'::jsonb end);
end $$;

-- 20.9 Institución: padrón permanente y plantillas
create or replace function public.cp_org(p_org_code text, p_org_key text) returns uuid language sql stable security definer set search_path = public, extensions as
$$ select id from organizations where code = upper(trim(p_org_code)) and key_hash = crypt(trim(coalesce(p_org_key, '')), key_hash) $$;

create or replace function public.create_org(p_org_code text, p_org_key text, p_name text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if length(trim(coalesce(p_org_key, ''))) < 10 then return cp_fail('KEY_TOO_SHORT'); end if;
  if upper(trim(p_org_code)) !~ '^[A-Z0-9-]{4,24}$' then return cp_fail('INVALID_CODE'); end if;
  insert into organizations (code, name, key_hash) values (upper(trim(p_org_code)), trim(p_name), crypt(trim(p_org_key), gen_salt('bf')));
  return jsonb_build_object('ok', true, 'code', upper(trim(p_org_code)));
exception when unique_violation then return cp_fail('DUPLICATE_CODE'); when not_null_violation then return cp_fail('INVALID_DATA');
end $$;

create or replace function public.org_get(p_org_code text, p_org_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o uuid := cp_org(p_org_code, p_org_key);
begin
  if o is null then return cp_fail('UNAUTHORIZED'); end if;
  return (select jsonb_build_object('ok', true, 'name', name, 'code', code) from organizations where id = o) || jsonb_build_object(
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'fullName', full_name, 'seatNumber', seat_number, 'faction', faction, 'factionColor', faction_color, 'role', role, 'email', email, 'active', active) order by seat_number, full_name) from org_members where org_id = o), '[]'),
    'templates', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'items', items, 'updatedAt', updated_at) order by name) from agenda_templates where org_id = o), '[]'));
end $$;

create or replace function public.org_save_members(p_org_code text, p_org_key text, p_rows jsonb, p_replace boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o uuid := cp_org(p_org_code, p_org_key);
begin
  if o is null then return cp_fail('UNAUTHORIZED'); end if;
  if exists (select 1 from jsonb_array_elements(p_rows) x join org_members m on m.id = (x->>'id')::uuid where m.org_id <> o) then return cp_fail('INVALID_DATA'); end if;
  if p_replace then delete from org_members where org_id = o and id not in (select (x->>'id')::uuid from jsonb_array_elements(p_rows) x); end if;
  insert into org_members as m (id, org_id, full_name, seat_number, faction, faction_color, role, email, active)
    select (x->>'id')::uuid, o, trim(x->>'fullName'), (x->>'seatNumber')::int, x->>'faction', x->>'factionColor', x->>'role', nullif(lower(trim(x->>'email')), ''), coalesce((x->>'active')::boolean, true) from jsonb_array_elements(p_rows) x
  on conflict (id) do update set full_name = excluded.full_name, seat_number = excluded.seat_number, faction = excluded.faction, faction_color = excluded.faction_color, role = excluded.role, email = excluded.email, active = excluded.active;
  if exists (select 1 from org_members where org_id = o and active group by seat_number having count(*) > 1) then raise exception unique_violation; end if;
  return jsonb_build_object('ok', true);
exception when unique_violation then return cp_fail('DUPLICATE_SEAT'); when check_violation or not_null_violation or invalid_text_representation then return cp_fail('INVALID_DATA');
end $$;

-- items: las mismas filas de presidency_save_motions, sin id ni parentId. p_template_id nulo = plantilla nueva.
create or replace function public.org_save_template(p_org_code text, p_org_key text, p_template_id uuid, p_name text, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o uuid := cp_org(p_org_code, p_org_key); i uuid;
begin
  if o is null then return cp_fail('UNAUTHORIZED'); end if;
  if coalesce(trim(p_name), '') = '' then return cp_fail('INVALID_DATA'); end if;
  if p_template_id is null then insert into agenda_templates (org_id, name, items) values (o, trim(p_name), p_items) returning id into i;
  else update agenda_templates set name = trim(p_name), items = p_items, updated_at = now() where id = p_template_id and org_id = o returning id into i; end if;
  if i is null then return cp_fail('TEMPLATE_NOT_FOUND'); end if;
  return jsonb_build_object('ok', true, 'id', i);
exception when check_violation or not_null_violation then return cp_fail('INVALID_DATA');
end $$;
create or replace function public.org_delete_template(p_org_code text, p_org_key text, p_template_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o uuid := cp_org(p_org_code, p_org_key);
begin
  if o is null then return cp_fail('UNAUTHORIZED'); end if;
  delete from agenda_templates where id = p_template_id and org_id = o;
  return jsonb_build_object('ok', true);
end $$;

-- Une la sala a la institución para que aparezca en su archivo y estadísticas.
create or replace function public.presidency_link_org(p_session_code text, p_presidency_key text, p_org_code text, p_org_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); o uuid := cp_org(p_org_code, p_org_key);
begin
  if v is null or o is null then return cp_fail('UNAUTHORIZED'); end if;
  update sessions set org_id = o where id = v;
  return cp_done(v);
end $$;

-- 20.10 Archivo (solo sesiones terminadas)
drop function if exists public.archive_search(text, date, date, integer);
drop function if exists public.archive_stats(date, date);
create or replace function public.cp_search(p_org uuid, p_query text, p_from date, p_to date, p_offset integer) returns jsonb
language sql stable security definer set search_path = public as $$
  with hit as (
    select s.* from sessions s where s.ended_at is not null and case when p_org is null then s.public_mode <> 'off' else s.org_id = p_org end
      and (p_from is null or s.started_at >= p_from) and (p_to is null or s.started_at < p_to + 1)
      and (coalesce(trim(p_query), '') = '' or position(lower(trim(p_query)) in lower(s.title || ' ' || s.chamber_name)) > 0
        or exists (select 1 from motions m where m.session_id = s.id and not m.is_test and position(lower(trim(p_query)) in lower(m.code || ' ' || m.title || ' ' || m.description)) > 0)))
  select jsonb_build_object('ok', true, 'total', (select count(*) from hit), 'sessions', coalesce((select jsonb_agg(jsonb_build_object('publicCode', case when h.public_mode <> 'off' then h.public_code end, 'code', case when p_org is not null then h.code end,
    'title', h.title, 'chamberName', h.chamber_name, 'startedAt', h.started_at, 'endedAt', h.ended_at, 'members', (select count(*) from members where session_id = h.id),
    'motions', (select coalesce(jsonb_agg(jsonb_build_object('code', m.code, 'title', m.title, 'result', m.declared_result) order by m.sort_order), '[]') from motions m where m.session_id = h.id and m.status = 'declared' and m.motion_type <> 'Votación en bloque')) order by h.started_at desc)
    from (select * from hit order by started_at desc limit 20 offset greatest(p_offset, 0)) h), '[]'))
$$;
create or replace function public.public_archive(p_query text default '', p_from date default null, p_to date default null, p_offset integer default 0) returns jsonb
language sql stable security definer set search_path = public as $$ select cp_search(null, p_query, p_from, p_to, p_offset) $$;
create or replace function public.org_archive(p_org_code text, p_org_key text, p_query text default '', p_from date default null, p_to date default null, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o uuid := cp_org(p_org_code, p_org_key);
begin if o is null then return cp_fail('UNAUTHORIZED'); end if; return cp_search(o, p_query, p_from, p_to, p_offset); end $$;

create or replace function public.org_stats(p_org_code text, p_org_key text, p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o uuid := cp_org(p_org_code, p_org_key);
begin
  if o is null then return cp_fail('UNAUTHORIZED'); end if;
  return (with s as (select id from sessions where org_id = o and ended_at is not null and (p_from is null or started_at >= p_from) and (p_to is null or started_at < p_to + 1)),
  att as (select m.full_name, count(*) total, count(*) filter (where m.attendance = 'present' or exists (select 1 from attendance_log l where l.member_id = m.id and l.event = 'entrada')) attended,
    (array_agg(m.faction order by m.created_at desc))[1] faction from members m join s on s.id = m.session_id group by m.full_name),
  v as (select n->>'fullName' full_name, n->>'faction' faction, n->>'choice' choice, h->>'id' voting, (h->>'secret')::boolean is true secret, coalesce((n->>'voted')::boolean, n->>'choice' is not null) voted
    from motions m join s on s.id = m.session_id, jsonb_array_elements(m.history) h, jsonb_array_elements(h->'nominalVotes') n where not m.is_test and h->>'blockId' is null),
  pv as (select full_name, count(*) votings, count(*) filter (where voted) cast_n from v group by full_name),
  fv as (select faction, voting, count(*) filter (where choice = 'favor') f, count(*) filter (where choice = 'contra') c, count(*) filter (where choice = 'abstencion') a from v where not secret group by faction, voting)
  select jsonb_build_object('ok', true, 'sessions', (select count(*) from s),
    'members', coalesce((select jsonb_agg(jsonb_build_object('fullName', a.full_name, 'faction', a.faction, 'sessions', a.total, 'attended', a.attended, 'votings', coalesce(pv.votings, 0), 'votesCast', coalesce(pv.cast_n, 0)) order by a.full_name) from att a left join pv using (full_name)), '[]'),
    'factions', coalesce((select jsonb_agg(x order by x->>'faction') from (select jsonb_build_object('faction', faction, 'favor', sum(f), 'contra', sum(c), 'abstencion', sum(a),
      'cohesion', round(avg(case when f + c + a > 0 then greatest(f, c, a)::numeric / (f + c + a) end) * 100, 1)) x from fv group by faction) y), '[]')));
end $$;

-- 20.12 VERSIÓN 4.2 -----------------------------------------------------------
-- Reglas por sala, clave maestra para crear instituciones, salas creadas solo por
-- una institución, recuperación de la clave de Presidencia, exportación y «ping».
alter table public.sessions add column if not exists majority_base text not null default 'total';
alter table public.sessions add column if not exists zero_tie text not null default 'empate';
do $$ begin
  alter table public.sessions add constraint sessions_majority_base_chk check (majority_base in ('total', 'present'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.sessions add constraint sessions_zero_tie_chk check (zero_tie in ('empate', 'rechazado'));
exception when duplicate_object then null; end $$;

create table if not exists public.app_settings (id boolean primary key default true check (id), master_key_hash text null);
revoke all on public.app_settings from anon, authenticated;

-- Solo se usa desde el SQL Editor de Supabase:  select public.admin_set_master_key('su-clave-maestra');
create or replace function public.admin_set_master_key(p_key text) returns text
language plpgsql security definer set search_path = public, extensions as $$
begin
  if length(trim(coalesce(p_key, ''))) < 10 then raise exception 'La clave maestra debe tener al menos 10 caracteres.'; end if;
  insert into app_settings (id, master_key_hash) values (true, crypt(trim(p_key), gen_salt('bf')))
    on conflict (id) do update set master_key_hash = excluded.master_key_hash;
  return 'Clave maestra guardada.';
end $$;
revoke all on function public.admin_set_master_key(text) from public, anon, authenticated;

-- Crear una institución exige la clave maestra.
drop function if exists public.create_org(text, text, text);
create or replace function public.create_org(p_org_code text, p_org_key text, p_name text, p_master_key text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare h text;
begin
  select master_key_hash into h from app_settings where id;
  if h is null then return cp_fail('MASTER_KEY_NOT_SET'); end if;
  if h <> crypt(trim(coalesce(p_master_key, '')), h) then return cp_fail('MASTER_KEY_INVALID'); end if;
  if length(trim(coalesce(p_org_key, ''))) < 10 then return cp_fail('KEY_TOO_SHORT'); end if;
  if upper(trim(p_org_code)) !~ '^[A-Z0-9-]{4,24}$' then return cp_fail('INVALID_CODE'); end if;
  insert into organizations (code, name, key_hash) values (upper(trim(p_org_code)), trim(p_name), crypt(trim(p_org_key), gen_salt('bf')));
  return jsonb_build_object('ok', true, 'code', upper(trim(p_org_code)));
exception when unique_violation then return cp_fail('DUPLICATE_CODE'); when not_null_violation then return cp_fail('INVALID_DATA');
end $$;

-- Las salas ya no se crean sin institución: create_session queda solo para uso interno.
revoke all on function public.create_session(text, text, text, text, integer) from public, anon, authenticated;
create or replace function public.org_create_session(p_org_code text, p_org_key text, p_session_code text, p_presidency_key text, p_title text, p_chamber_name text, p_quorum integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o uuid := cp_org(p_org_code, p_org_key); r jsonb;
begin
  if o is null then return cp_fail('ORG_UNAUTHORIZED'); end if;
  r := create_session(p_session_code, p_presidency_key, p_title, p_chamber_name, p_quorum);
  if (r->>'ok')::boolean then update sessions set org_id = o where code = r->>'code'; end if;
  return r;
end $$;

-- Salas de la institución y nueva clave de Presidencia si se perdió.
create or replace function public.org_rooms(p_org_code text, p_org_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o uuid := cp_org(p_org_code, p_org_key);
begin
  if o is null then return cp_fail('UNAUTHORIZED'); end if;
  return jsonb_build_object('ok', true, 'rooms', coalesce((select jsonb_agg(jsonb_build_object('code', s.code, 'title', s.title, 'startedAt', s.started_at,
    'endedAt', s.ended_at, 'members', (select count(*) from members m where m.session_id = s.id)) order by s.started_at desc)
    from (select * from sessions where org_id = o order by started_at desc limit 200) s), '[]'));
end $$;

create or replace function public.org_reset_room_key(p_org_code text, p_org_key text, p_session_code text, p_new_key text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o uuid := cp_org(p_org_code, p_org_key); v uuid;
begin
  if o is null then return cp_fail('UNAUTHORIZED'); end if;
  if length(trim(coalesce(p_new_key, ''))) < 10 then return cp_fail('KEY_TOO_SHORT'); end if;
  select id into v from sessions where code = upper(trim(p_session_code)) and org_id = o;
  if v is null then return cp_fail('SESSION_NOT_FOUND'); end if;
  update session_secrets set presidency_key_hash = crypt(trim(p_new_key), gen_salt('bf')) where session_id = v;
  perform set_config('cp.actor', 'Institución', true);
  perform cp_audit(v, 'clave_presidencia_restablecida', '{}');
  return jsonb_build_object('ok', true);
end $$;

-- Exportación del período: asistencia y votaciones de todas las salas vinculadas.
create or replace function public.org_export(p_org_code text, p_org_key text, p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o uuid := cp_org(p_org_code, p_org_key);
begin
  if o is null then return cp_fail('UNAUTHORIZED'); end if;
  return jsonb_build_object('ok', true, 'sessions', coalesce((select jsonb_agg(jsonb_build_object(
      'code', s.code, 'title', s.title, 'chamberName', s.chamber_name, 'startedAt', s.started_at, 'endedAt', s.ended_at,
      'members', coalesce((select jsonb_agg(jsonb_build_object('seatNumber', m.seat_number, 'fullName', m.full_name, 'faction', m.faction, 'role', m.role,
          'attendance', m.attendance,
          'firstEntry', (select min(l.at) from attendance_log l where l.member_id = m.id and l.event = 'entrada'),
          'lastExit', (select max(l.at) from attendance_log l where l.member_id = m.id and l.event = 'salida')) order by m.seat_number)
        from members m where m.session_id = s.id), '[]'),
      'votings', coalesce((select jsonb_agg(h order by h->>'closedAt') from motions q, jsonb_array_elements(q.history) h
        where q.session_id = s.id and not q.is_test and h->>'blockId' is null), '[]')) order by s.started_at)
    from sessions s where s.org_id = o and (p_from is null or s.started_at >= p_from) and (p_to is null or s.started_at < p_to + 1)), '[]'));
end $$;

-- Mantiene activo el proyecto gratuito de Supabase (lo llama una tarea de GitHub).
create or replace function public.ping() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'now', clock_timestamp(), 'sessions', (select count(*) from sessions))
$$;

-- Reglas por sala.
create or replace function public.presidency_update_session(p_session_code text, p_presidency_key text, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); a uuid;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  if p_patch ? 'activeMotionId' then
    if cp_voting(v) then return cp_fail('VOTING_OPEN'); end if;
    a := (p_patch->>'activeMotionId')::uuid;
    if a is not null and not exists (select 1 from motions where id = a and session_id = v) then return cp_fail('MOTION_NOT_FOUND'); end if;
    update sessions set active_motion_id = a where id = v;
  end if;
  if (p_patch ? 'majorityBase' or p_patch ? 'zeroTie') and cp_voting(v) then return cp_fail('VOTING_OPEN'); end if;
  update sessions set title = coalesce(nullif(trim(p_patch->>'title'), ''), title), chamber_name = coalesce(nullif(trim(p_patch->>'chamberName'), ''), chamber_name),
    quorum_required = greatest(coalesce((p_patch->>'quorumRequired')::int, quorum_required), 0),
    auto_attendance = coalesce((p_patch->>'autoAttendance')::boolean, auto_attendance), access_mode = coalesce(p_patch->>'accessMode', access_mode),
    single_device = coalesce((p_patch->>'singleDevice')::boolean, single_device), public_mode = coalesce(p_patch->>'publicMode', public_mode),
    majority_base = coalesce(p_patch->>'majorityBase', majority_base), zero_tie = coalesce(p_patch->>'zeroTie', zero_tie) where id = v;
  return cp_done(v);
exception when check_violation or invalid_text_representation then return cp_fail('INVALID_DATA');
end $$;

create or replace function public.cp_track_sessions() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.ended_at is not null and old.ended_at is null then perform cp_audit(new.id, 'sesion_terminada', '{}');
  elsif new.recess_at is not null and old.recess_at is null then perform cp_audit(new.id, 'receso_iniciado', jsonb_build_object('motivo', new.recess_reason, 'hasta', new.recess_until));
  elsif new.recess_at is null and old.recess_at is not null then perform cp_audit(new.id, 'receso_terminado', '{}');
  elsif new.recess_until is distinct from old.recess_until then perform cp_audit(new.id, 'receso_modificado', jsonb_build_object('hasta', new.recess_until));
  elsif (new.title, new.chamber_name, new.quorum_required, new.auto_attendance, new.access_mode, new.single_device, new.public_mode, new.majority_base, new.zero_tie)
    is distinct from (old.title, old.chamber_name, old.quorum_required, old.auto_attendance, old.access_mode, old.single_device, old.public_mode, old.majority_base, old.zero_tie) then
    perform cp_audit(new.id, 'sesion_configurada', jsonb_build_object('titulo', new.title, 'quorum', new.quorum_required, 'asistencia_automatica', new.auto_attendance,
      'acceso', new.access_mode, 'un_telefono', new.single_device, 'vista_publica', new.public_mode, 'mayoria_sobre', new.majority_base, 'empate_cero', new.zero_tie));
  end if;
  return null;
end $$;

create or replace function public.presidency_close_voting(p_session_code text, p_presidency_key text, p_motion_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := cp_mesa(p_session_code, p_presidency_key, false); m motions; t timestamptz; f int; c int; a int; tot int; pres int; need int; q int; res text; roll jsonb; mb text; zt text; base int;
begin
  if v is null then return cp_fail('UNAUTHORIZED'); end if;
  select * into m from motions where id = p_motion_id and session_id = v for update;
  if not found or m.status <> 'open' then return cp_fail('VOTING_CLOSED'); end if;
  t := clock_timestamp(); q := cp_quorum(v);
  select count(*), count(*) filter (where b.attendance = 'present'), count(*) filter (where b.attendance = 'present' and x.choice = 'favor'),
    count(*) filter (where b.attendance = 'present' and x.choice = 'contra'), count(*) filter (where b.attendance = 'present' and x.choice = 'abstencion'),
    coalesce(jsonb_agg(jsonb_build_object('memberId', b.id, 'seatNumber', b.seat_number, 'fullName', b.full_name, 'faction', b.faction, 'factionColor', b.faction_color,
      'role', b.role, 'attendance', b.attendance, 'voted', b.attendance = 'present' and x.id is not null,
      'choice', case when b.attendance = 'present' then x.choice end, 'via', case when b.attendance = 'present' then x.via end) order by b.seat_number), '[]')
    into tot, pres, f, c, a, roll
    from members b left join votes x on x.member_id = b.id and x.motion_id = m.id and x.round = m.round where b.session_id = v;
  if m.secret then select favor, contra, abstencion into f, c, a from secret_tally where motion_id = m.id and round = m.round; end if;
  -- Reglas de la sala: mayoría absoluta y calificada sobre el total o sobre los presentes; empate 0 a 0.
  select majority_base, zero_tie into mb, zt from sessions where id = v;
  base := case when mb = 'present' then pres else tot end;
  need := case m.majority_rule when 'simple' then c + 1 when 'absoluta' then base / 2 + 1 else (base * 2 + 2) / 3 end;
  res := case when f >= need then 'APROBADO'
    when m.majority_rule = 'simple' and f = c then case when f = 0 and zt = 'rechazado' then 'RECHAZADO' else 'EMPATE' end
    else 'RECHAZADO' end;
  update motions set status = 'closed', closed_at = t, history = history || jsonb_build_array(jsonb_build_object(
    'id', 'hist-' || m.id || '-r' || m.round, 'motionId', m.id, 'parentId', m.parent_id, 'secret', m.secret, 'isTest', m.is_test,
    'blockItems', (select jsonb_agg(jsonb_build_object('code', i.code, 'title', i.title) order by i.sort_order) from motions i where i.block_id = m.id), 'code', m.code, 'motionType', m.motion_type, 'title', m.title, 'description', m.description,
    'majorityRule', m.majority_rule, 'round', m.round, 'result', res, 'openedAt', m.opened_at, 'closedAt', t, 'declaredAt', null, 'totalMembers', tot, 'presentCount', pres,
    'absentCount', tot - pres, 'quorumRequired', q, 'hadQuorum', pres >= q, 'favorCount', f, 'contraCount', c, 'abstencionCount', a,
    'unvotedPresentCount', pres - f - c - a, 'requiredVotes', need, 'majorityBase', mb, 'nominalVotes', roll)) where id = m.id;
  return cp_done(v) || jsonb_build_object('result', res);
end $$;

-- 21) PERMISOS Y TIEMPO REAL --------------------------------------------------
do $$ declare f record; t text; begin
  for f in select p.oid::regprocedure sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
    and (p.proname ~ '^(presidency|mesa|delegate|public|org|cp)_' or p.proname in ('create_org', 'verify_minutes', 'motion_text', 'session_snapshot', 'authenticate_delegate', 'cast_delegate_vote', 'ping')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname = 'delegate_login_email' then execute format('grant execute on function %s to authenticated', f.sig);
    elsif f.proname !~ '^cp_' then execute format('grant execute on function %s to anon, authenticated', f.sig); end if;
  end loop;
  -- Las tablas dejan de ser legibles con la clave pública: antes cualquiera podía listar
  -- todas las salas y sus votos. Ahora los datos salen solo por las funciones.
  foreach t in array array['sessions','members','motions','votes','speech_requests'] loop
    execute format('revoke all on public.%I from anon, authenticated', t);
    if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime drop table public.%I', t);
    end if;
  end loop;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'room_pulse') then
    alter publication supabase_realtime add table public.room_pulse;
  end if;
end $$;
-- Va al final: con estos disparadores activos no se pueden modificar las tablas en la misma ejecución.
do $$ declare t text; begin
  foreach t in array array['sessions','members','motions','votes','speech_requests','room_messages','minutes'] loop
    execute format('drop trigger if exists cp_pulse on public.%I', t);
    execute format('create constraint trigger cp_pulse after insert or update or delete on public.%I deferrable initially deferred for each row execute function public.cp_pulse_row()', t);
  end loop;
end $$;

notify pgrst, 'reload schema';
`;
