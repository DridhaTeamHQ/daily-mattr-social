-- ─────────────────────────────────────────────────────────────────────────────
-- 0060 — Setting a referral count, atomically
--
-- `applyReferralCount` used to read an ambassador's counted installs, work out
-- the difference, and then insert or void rows in separate requests. Two calls
-- for the same person at once (the Google Sheet's script fired twice within
-- half a second on 2 Dec) both read the same old count and both added the
-- difference, so the installs and their points were credited twice, and the
-- ambassador was told twice.
--
-- This function does the read and the write in one transaction, holding a row
-- lock on the ambassador's profile, so a second call waits for the first and
-- then sees its result. It writes the conversion rows and their flat point
-- credits / reversals; the app still runs the bonus, badges and notification
-- off what it returns.
--
-- Returns:
--   outcome  'ok' | 'missing' (no such profile) | 'locked' (would add while the
--            board is locked; nothing written)
--   before   counted installs for the version before this call
--   added    rows inserted
--   removed  rows voided
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.set_referral_count(
  p_profile_id uuid,
  p_count      integer,
  p_version    smallint,
  p_points     integer,
  p_actor_id   uuid,
  p_allow_add  boolean
)
returns table (outcome text, before integer, added integer, removed integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code    text;
  v_before  integer;
  v_ids     uuid[];
  v_stamp   text := to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS');
begin
  if p_count is null or p_count < 0 or p_count > 10000 then
    raise exception 'count out of range: %', p_count;
  end if;

  -- The lock. Every caller for this ambassador queues here.
  select p.referral_code into v_code
    from public.profiles p
   where p.id = p_profile_id
     for update;
  if not found then
    return query select 'missing'::text, 0, 0, 0;
    return;
  end if;

  select count(*)::integer into v_before
    from public.referral_conversions rc
   where rc.ambassador_id = p_profile_id
     and rc.status = 'counted'
     and rc.version = p_version;

  -- ─── Add ──────────────────────────────────────────────────────────────────
  if p_count > v_before then
    if not p_allow_add then
      return query select 'locked'::text, v_before, 0, 0;
      return;
    end if;

    with ins as (
      insert into public.referral_conversions
        (ambassador_id, code, external_user_ref, source, status, version)
      select p_profile_id,
             v_code,
             'manual-' || p_profile_id || '-' || v_stamp || '-' || g,
             'manual',
             'counted',
             p_version
        from generate_series(1, p_count - v_before) g
      returning id
    )
    select array_agg(id) into v_ids from ins;

    if p_points > 0 then
      insert into public.point_ledger
        (ambassador_id, delta, reason, source_type, source_id, note, created_by)
      select p_profile_id, p_points, 'referral', 'referral_conversion', id::text,
             'App download confirmed', p_actor_id
        from unnest(v_ids) id;
    end if;

    return query select 'ok'::text, v_before, p_count - v_before, 0;
    return;
  end if;

  -- ─── Remove ───────────────────────────────────────────────────────────────
  if p_count < v_before then
    -- Newest manual rows first; imported ones only once no manual rows are left.
    with victims as (
      select rc.id
        from public.referral_conversions rc
       where rc.ambassador_id = p_profile_id
         and rc.status = 'counted'
         and rc.version = p_version
       order by (rc.source = 'manual') desc, rc.converted_at desc, rc.id
       limit v_before - p_count
    ),
    upd as (
      update public.referral_conversions rc
         set status = 'void', notes = 'Adjusted by an admin'
        from victims v
       where rc.id = v.id
      returning rc.id
    )
    select array_agg(id) into v_ids from upd;

    if p_points > 0 then
      -- Compensating rows, never deletions.
      insert into public.point_ledger
        (ambassador_id, delta, reason, source_type, source_id, note, created_by)
      select p_profile_id, -p_points, 'revoke', 'referral_conversion', id::text,
             'Referral count corrected', p_actor_id
        from unnest(v_ids) id;
    end if;

    return query select 'ok'::text, v_before, 0, v_before - p_count;
    return;
  end if;

  return query select 'ok'::text, v_before, 0, 0;
end;
$$;

revoke all on function public.set_referral_count(uuid, integer, smallint, integer, uuid, boolean)
  from public, anon, authenticated;

grant execute on function public.set_referral_count(uuid, integer, smallint, integer, uuid, boolean)
  to service_role;

comment on function public.set_referral_count(uuid, integer, smallint, integer, uuid, boolean) is
  'Sets an ambassador''s counted installs for a version under a row lock, writing the conversion rows and their flat point credits or reversals. Concurrent calls serialise instead of both adding the difference.';
