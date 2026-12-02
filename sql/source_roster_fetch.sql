-- ============================================================================
-- source_roster_fetch.sql — "Fetch from Source" for Admin → Add New League.
--
-- Reads a league's PLAYERS and their FLAGS from the External Source site, for a
-- league that does not exist here yet, and hands the list back to the Add
-- League form, which replaces its Roster with it.
--
-- Why not the ordinary sync tables: external_source_sync_log/_events are keyed
-- by a league row (FK to public.leagues). A league being created has no row yet,
-- so a roster fetch is keyed by its own REQUEST instead:
--
--   browser ── request_source_roster(name) ──► row here + workflow_dispatch
--                                              (sync-source.yml, roster_request=<id>)
--   sync-source.js (ROSTER_REQUEST mode) ── signs in, opens the league, reads the
--       roster, uploads missing flag images to the `flags` bucket, and writes the
--       result INTO the row (service_role) ── nothing else in the database moves.
--   browser ── source_roster_status(id) ──► polls until done / error.
--
-- The connection story (connecting / signing in) is still written as SITE-level
-- events (external_source_sync_events, league_id null), which the form streams
-- exactly like Run Now does.
--
-- Run order: after sql/external_source_scheduler.sql and
-- sql/admin_write_allowlist_2026-10-09.sql (uses public.is_admin()).
-- Re-runnable.
-- ============================================================================

begin;

create table if not exists public.source_roster_requests (
  id              uuid primary key default gen_random_uuid(),
  source_name     text not null check (length(btrim(source_name)) between 1 and 200),
  requested_by    text default auth.email(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  http_request_id bigint,           -- pg_net request id of the workflow dispatch
  status          text not null default 'queued'
                  check (status in ('queued', 'running', 'done', 'error')),
  message         text,             -- the job's plain-language line for the admin
  players         jsonb,            -- [{ "name": "...", "flag": "IL" }, ...] when done
  skipped         int not null default 0,  -- roster entries with no name on the source
  flags_added     text[] not null default '{}',
  flags_failed    text[] not null default '{}'
);

create index if not exists idx_source_roster_requests_created
  on public.source_roster_requests (created_at desc);

-- Read by the admin only through the two functions below; written by the job
-- with the service role. No direct client access at all.
alter table public.source_roster_requests enable row level security;
revoke all on public.source_roster_requests from anon, authenticated;
grant select, insert, update, delete on public.source_roster_requests to service_role;

-- ── Ask for a roster ────────────────────────────────────────────────────────
create or replace function public.request_source_roster(p_source_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  pat     text;
  v_name  text := btrim(coalesce(p_source_name, ''));
  v_id    uuid;
  req_id  bigint;
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if v_name = '' then
    raise exception 'source league name is empty';
  end if;

  select decrypted_secret into pat from vault.decrypted_secrets where name = 'github_dispatch_pat';
  if pat is null then
    raise exception 'external_source_scheduler: vault secret "github_dispatch_pat" is not set';
  end if;

  -- A request is only useful for the minutes the form waits on it.
  delete from public.source_roster_requests where created_at < now() - interval '30 days';

  insert into public.source_roster_requests (source_name) values (v_name)
  returning id into v_id;

  select net.http_post(
    url := 'https://api.github.com/repos/guyeli31/Shabi_Israel/actions/workflows/sync-source.yml/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || pat,
      'Accept', 'application/vnd.github+json',
      'Content-Type', 'application/json',
      'User-Agent', 'shabi-israel-sync'
    ),
    body := jsonb_build_object(
      -- Same ref as _dispatch_external_source_sync (flip to 'main' at cutover).
      'ref', 'development',
      'inputs', jsonb_build_object(
        'mode', 'fast',
        'roster_request', v_id::text
      )
    )
  ) into req_id;

  update public.source_roster_requests set http_request_id = req_id where id = v_id;
  return v_id;
end;
$$;

revoke all on function public.request_source_roster(text) from public, anon;
grant execute on function public.request_source_roster(text) to authenticated;

-- ── Poll it ─────────────────────────────────────────────────────────────────
-- `stage` has the same meaning as external_source_sync_status()'s (pending /
-- accepted / rejected — did GitHub take the dispatch), so the form reuses the
-- Run Now dispatch poller; the rest is the job's own progress and result.
create or replace function public.source_roster_status(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r           public.source_roster_requests%rowtype;
  resp_status int;
  resp_error  text;
  resp_body   text;
  v_stage     text;
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into r from public.source_roster_requests where id = p_id;
  if not found then
    return jsonb_build_object('stage', 'none');
  end if;

  select status_code, error_msg, content
    into resp_status, resp_error, resp_body
  from net._http_response
  where id = r.http_request_id;

  v_stage := case
    when not found then 'pending'
    when resp_status between 200 and 299 then 'accepted'
    else 'rejected'
  end;

  return jsonb_build_object(
    'stage',        v_stage,
    'status_code',  resp_status,
    'error',        case when resp_status >= 300
                         then left(coalesce(nullif(resp_error, ''), resp_body), 300)
                         else null end,
    'status',       r.status,
    'message',      r.message,
    'players',      r.players,
    'skipped',      r.skipped,
    'flags_added',  to_jsonb(r.flags_added),
    'flags_failed', to_jsonb(r.flags_failed),
    'updated_at',   r.updated_at
  );
end;
$$;

revoke all on function public.source_roster_status(uuid) from public, anon;
grant execute on function public.source_roster_status(uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
