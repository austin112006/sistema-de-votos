// Copia exacta de /supabase.sql. Si cambia uno, cambie el otro.
export const SUPABASE_SCHEMA_SQL = String.raw`-- ============================================================================
-- CÁMARA PLENARIA · Esquema Supabase, versión 2
-- Pegar completo en Supabase > SQL Editor > Run. Se puede ejecutar varias veces.
-- Actualiza la versión 1 sin borrar miembros, iniciativas ni votos.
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
`;
