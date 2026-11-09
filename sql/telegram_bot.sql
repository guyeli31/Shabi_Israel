-- Shabi Israel — Telegram notifications for newly played matches.
--
-- A new row in match_history IS a newly played match: every path that records a
-- result (the External Source sync, a mail report, a manual result / technical
-- win) lands there, and a league rename is an UPDATE (ON UPDATE CASCADE), not
-- an INSERT, so it cannot fire this.
--
-- The trigger only decides "this is new and someone follows the league" and
-- pings the `telegram-bot` Edge Function with the row's id. Everything that
-- talks to Telegram (the message, the league menu, the "more details" button)
-- lives in ONE place: supabase-migration/supabase/functions/telegram-bot/.
--
-- Re-runnable. Needs pg_net + supabase_vault (both already used by
-- sql/external_source_scheduler.sql). Two Vault secrets, created by the
-- per-install file the setup script writes (node scripts/telegram-setup.mjs):
--   telegram_notify_url      — the function's URL
--   telegram_webhook_secret  — shared secret, also the function's TG_WEBHOOK_SECRET
-- Without them the trigger does nothing (and never fails the write).

-- ============================================================================
-- 1. Tables — service_role only (RLS on, no policies, no anon/authenticated grant)
-- ============================================================================

-- Chats allowed to use the bot. A chat gets in only through /start <code>,
-- where the code is the function's TG_START_CODE secret.
create table if not exists public.tg_chats (
  chat_id     bigint primary key,
  label       text,
  created_at  timestamptz not null default now()
);

-- Which chat follows which league. ON UPDATE CASCADE keeps a subscription
-- through a league rename.
create table if not exists public.tg_subscriptions (
  chat_id     bigint not null references public.tg_chats(chat_id) on delete cascade,
  league_id   text   not null references public.leagues(id) on update cascade on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (chat_id, league_id)
);

-- One notification per pairing, ever. The reconcile can delete and re-insert a
-- pairing's history row; without this it would be announced twice.
create table if not exists public.tg_notified (
  league_id    text   not null references public.leagues(id) on update cascade on delete cascade,
  player_a     text   not null,
  player_b     text   not null,
  history_id   bigint not null,
  notified_at  timestamptz not null default now(),
  primary key (league_id, player_a, player_b)
);

alter table public.tg_chats         enable row level security;
alter table public.tg_subscriptions enable row level security;
alter table public.tg_notified      enable row level security;

revoke all on public.tg_chats, public.tg_subscriptions, public.tg_notified from public, anon, authenticated;
grant select, insert, update, delete on public.tg_chats, public.tg_subscriptions, public.tg_notified to service_role;

-- Everything already recorded counts as announced, so switching this on (or
-- re-running the file) never floods the chat with old matches.
insert into public.tg_notified (league_id, player_a, player_b, history_id)
select league_id, player_a, player_b, id from public.match_history
on conflict do nothing;

-- ============================================================================
-- 2. What the bot reads — ONE call per action
-- ============================================================================
-- The database sits far from the function (Singapore vs. the region nearest
-- Telegram), so every query is a long round trip. A tap therefore costs exactly
-- one call: each function below answers a whole bot action, including the
-- "is this chat allowed" check. service_role only.

-- Everything a match message shows. The ordinal is the match's place in the
-- league's timeline (played-at order, as the site's history picker replays it);
-- the total is the league's fixtures less the cancelled ones.
create or replace function public.tg_card(p_history_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', h.id, 'league_id', h.league_id, 'league_type', l.league_type,
    'player_a', h.player_a, 'player_b', h.player_b,
    'score_a', h.score_a, 'score_b', h.score_b,
    'pr_a', h.pr_a, 'pr_b', h.pr_b,
    'luck_a', h.luck_a, 'luck_b', h.luck_b,
    'match_length', l.match_length,
    -- has_exact_time = false carries a DAY stored as 00:00 UTC: no conversion.
    'played_at', case when h.has_exact_time
                      then to_char(h.updated_at at time zone 'Asia/Jerusalem', 'DD/MM/YYYY · HH24:MI')
                      else to_char(h.updated_at at time zone 'UTC', 'DD/MM/YYYY') end,
    'flag_a', coalesce(nullif(l.custom_flags->>h.player_a, ''), 'IL'),
    'flag_b', coalesce(nullif(l.custom_flags->>h.player_b, ''), 'IL'),
    'seq', (select count(*) from public.match_history x
             where x.league_id = h.league_id
               and (x.updated_at, x.id) <= (h.updated_at, h.id)),
    'total', (select count(*) from public.matches m
               where m.league_id = h.league_id
                 and not exists (
                   select 1 from public.manual_overrides o
                    where o.league_id = m.league_id and o.type = 'cancelled'
                      and ((o.player_a = m.player_a and o.player_b = m.player_b)
                        or (o.player_a = m.player_b and o.player_b = m.player_a))))
  )
  from public.match_history h
  join public.leagues l on l.id = h.league_id
  where h.id = p_history_id;
$$;

-- The announcement: the card and every chat following its league.
create or replace function public.tg_notify_payload(p_history_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'card', public.tg_card(p_history_id),
    'chats', coalesce((select jsonb_agg(s.chat_id)
                         from public.tg_subscriptions s
                         join public.match_history h on h.league_id = s.league_id
                        where h.id = p_history_id), '[]'::jsonb));
$$;

-- A "more details" tap: the card, if this chat may see it.
create or replace function public.tg_open(p_chat bigint, p_history_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'allowed', exists (select 1 from public.tg_chats where chat_id = p_chat),
    'card', case when exists (select 1 from public.tg_chats where chat_id = p_chat)
                 then public.tg_card(p_history_id) end);
$$;

-- The league menu: running, visible leagues and whether this chat follows each.
create or replace function public.tg_menu(p_chat bigint)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'allowed', exists (select 1 from public.tg_chats where chat_id = p_chat),
    'leagues', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', l.id, 'type', l.league_type,
               'on', exists (select 1 from public.tg_subscriptions s
                              where s.chat_id = p_chat and s.league_id = l.id))
             order by l.id)
        from public.leagues l
       where l.running and not l.hidden), '[]'::jsonb));
$$;

-- A tap on a league in the menu: flip it, then the menu as it now stands.
create or replace function public.tg_toggle(p_chat bigint, p_league text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_state text;
begin
  if not exists (select 1 from public.tg_chats where chat_id = p_chat) then
    return jsonb_build_object('allowed', false);
  end if;
  if not exists (select 1 from public.leagues where id = p_league and running) then
    v_state := 'inactive';
  else
    delete from public.tg_subscriptions where chat_id = p_chat and league_id = p_league;
    if found then
      v_state := 'off';
    else
      insert into public.tg_subscriptions (chat_id, league_id) values (p_chat, p_league);
      v_state := 'on';
    end if;
  end if;
  return public.tg_menu(p_chat) || jsonb_build_object('state', v_state);
end;
$$;

-- /start: register the chat (the function has already checked the code).
create or replace function public.tg_register(p_chat bigint, p_label text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.tg_chats (chat_id, label) values (p_chat, p_label)
  on conflict (chat_id) do nothing;
  return public.tg_menu(p_chat);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'tg_card(bigint)', 'tg_notify_payload(bigint)', 'tg_open(bigint,bigint)',
    'tg_menu(bigint)', 'tg_toggle(bigint,text)', 'tg_register(bigint,text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;

-- ============================================================================
-- 3. The trigger
-- ============================================================================
create or replace function public.tg_on_history_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url    text;
  v_secret text;
begin
  -- A match played a week ago that only now reached the DB is history, not news.
  if new.updated_at < now() - interval '7 days' then
    return null;
  end if;
  if not exists (select 1 from public.leagues where id = new.league_id and running) then
    return null;
  end if;
  if not exists (select 1 from public.tg_subscriptions where league_id = new.league_id) then
    return null;
  end if;

  insert into public.tg_notified (league_id, player_a, player_b, history_id)
  values (new.league_id, new.player_a, new.player_b, new.id)
  on conflict do nothing;
  if not found then
    return null;  -- already announced
  end if;

  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'telegram_notify_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'telegram_webhook_secret';
  if v_url is null or v_secret is null then
    return null;
  end if;

  -- pg_net queues the request in this transaction and sends it after COMMIT,
  -- so the function always finds the row, and a rolled-back sync sends nothing.
  perform net.http_post(
    url     := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', v_secret),
    body    := jsonb_build_object('kind', 'notify', 'history_id', new.id)
  );
  return null;
exception when others then
  -- A notification is never worth failing a sync for.
  raise warning 'telegram notify skipped for match_history %: %', new.id, sqlerrm;
  return null;
end;
$$;

revoke execute on function public.tg_on_history_insert() from public, anon, authenticated;

drop trigger if exists trg_tg_notify_new_match on public.match_history;
create trigger trg_tg_notify_new_match
  after insert on public.match_history
  for each row execute function public.tg_on_history_insert();

-- ============================================================================
-- 4. A follow carries over to the next league of the same series
-- ============================================================================
-- Leagues run monthly, one per series at a time: "November 2026",
-- "November 2026 Regular", "November 2026 UBC" are followed by the same three
-- for December. A series is the league type plus whatever the name says after
-- its "<Month> <Year>" — so following November 2026 UBC means following the
-- UBC series, and the user never re-picks leagues at the start of a month.
--
-- When a league becomes running (created running, or switched on), every chat
-- that follows the PREVIOUS league of its series (latest issue_date before
-- it) follows it too, and is told so. Someone who unfollowed the previous
-- league is not carried. The old league's row stays; it simply stops
-- producing news once it is no longer running.
create or replace function public.tg_series(p_id text, p_type text)
returns text
language sql
immutable
as $$
  select coalesce(p_type, '') || '|'
      || lower(btrim(regexp_replace(p_id, '^\s*[A-Za-z]+\s+\d{4}\s*', '')));
$$;

create or replace function public.tg_on_league_running()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev   text;
  v_chats  jsonb;
  v_url    text;
  v_secret text;
begin
  if not new.running or (tg_op = 'UPDATE' and old.running) then
    return null;
  end if;

  select p.id into v_prev
    from public.leagues p
   where p.id <> new.id
     and public.tg_series(p.id, p.league_type) = public.tg_series(new.id, new.league_type)
     and coalesce(p.issue_date, p.created_at::date) <= coalesce(new.issue_date, new.created_at::date)
   order by coalesce(p.issue_date, p.created_at::date) desc, p.created_at desc
   limit 1;
  if v_prev is null then
    return null;
  end if;

  with ins as (
    insert into public.tg_subscriptions (chat_id, league_id)
    select s.chat_id, new.id from public.tg_subscriptions s where s.league_id = v_prev
    on conflict do nothing
    returning chat_id
  )
  select jsonb_agg(chat_id) into v_chats from ins;
  if v_chats is null then
    return null;
  end if;

  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'telegram_notify_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'telegram_webhook_secret';
  if v_url is null or v_secret is null then
    return null;
  end if;
  perform net.http_post(
    url     := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', v_secret),
    body    := jsonb_build_object('kind', 'carried', 'league_id', new.id, 'from_league', v_prev, 'chats', v_chats)
  );
  return null;
exception when others then
  -- Never worth failing a league's creation for.
  raise warning 'telegram carry-over skipped for league %: %', new.id, sqlerrm;
  return null;
end;
$$;

revoke execute on function public.tg_on_league_running() from public, anon, authenticated;

drop trigger if exists trg_tg_league_running on public.leagues;
create trigger trg_tg_league_running
  after insert or update of running on public.leagues
  for each row execute function public.tg_on_league_running();
