/**
 * syncLog.js — Shared "External Source" sync activity-log helpers.
 *
 * Extracted from leagueManager.js so both the (now removed) per-league card and
 * the dedicated Sync page's Run-Now report cards render identical live logs. A
 * logger is bound to a target element (createSyncLog), so the same code drives a
 * single fixed panel or one card per league.
 *
 * The log only DISPLAYS lines. The user-facing wording of sync progress is
 * authored by the sync job (scripts/sync-source.js) and stored in
 * external_source_sync_events — here we just poll and render.
 */

import { supabase } from '../data/supabaseClient.js';
import { revealMsg } from './msgScroll.js';

const DEFAULT_MAX = 10;

/**
 * Bind a running, colour-coded, auto-scrolling log to one element.
 * Reuses the existing `.bgsync-log` / `.admin-msg` chrome in css/admin.css.
 *
 * `reveal` (default true) scrolls the log into view as lines land. Pass false
 * where the log is NOT what the user should be watching — on the Sync page the
 * stage timers own the viewport during a run, and a log that scrolled itself
 * into view on every line would keep yanking the page away from them.
 *
 * @returns {{ log:Function, status:Function, clear:()=>void, el:HTMLElement }}
 */
export function createSyncLog(el, { max = DEFAULT_MAX, reveal = true } = {}) {
    function append(html, type) {
        if (!el) return;
        el.classList.add('bgsync-log');
        const line = document.createElement('div');
        line.className = `admin-msg admin-msg-${type}`;
        line.innerHTML = html;
        el.appendChild(line);
        while (el.children.length > max) el.removeChild(el.firstChild);
        el.scrollTop = el.scrollHeight; // the log's own box always follows the newest line
        if (reveal) revealMsg(el);      // …but only scroll the PAGE when this log is the focus
    }

    // `when` (ISO string / Date) stamps the line with the event's real time — used
    // when replaying a past run. Live callers omit it and get the current time.
    function log(message, type = 'info', when = null) {
        const d = when ? new Date(when) : new Date();
        const t = d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
        // A replayed line (Last run) carries the event's real timestamp — prefix
        // the date so a past run reads as a dated record, not a bare wall clock.
        // Live lines (when == null) happen now, so the time alone is enough.
        // Date is built as DD/MM/YYYY explicitly (not toLocaleDateString, whose
        // field ORDER follows the browser locale — US browsers would show M/D/Y).
        const date = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
        const stamp = when ? `${date} ${t}` : t;
        append(`<span class="bgsync-log-time">${stamp}</span> ${message}`, type);
    }

    // A NON-event line — a placeholder / loading / error notice, not a run event.
    // No timestamp: "No runs recorded yet." isn't dated, and a live clock there
    // (with or without today's date) would read as if something just happened.
    function status(message, type = 'info') {
        append(`<span class="bgsync-log-status">${message}</span>`, type);
    }

    function clear() {
        if (el) { el.innerHTML = ''; el.classList.remove('bgsync-log'); }
    }
    return { log, status, clear, el };
}

/** Turn a raw dispatch failure into one plain sentence the site owner can act on. */
export function friendlySyncError(err) {
    if (err && err.rejectedCode != null) {
        const c = err.rejectedCode;
        if (c === 401 || c === 403) return "Couldn't start — the site connection isn't authorized (check the access token).";
        if (c === 422) return "Couldn't start — the automation isn't published on the site yet (needs the main branch).";
        return "Couldn't start — the site refused the request.";
    }
    const m = (err && err.message) || '';
    if (/Could not find the function/i.test(m)) return "The sync isn't fully set up on the server yet.";
    if (/vault|github_dispatch_pat/i.test(m)) return "The sync isn't fully configured — the site access token is missing.";
    return "Couldn't start the sync — please try again in a moment.";
}

/** Newest event id for a league (anchor a live stream immune to clock skew). */
export async function latestEventId(leagueId) {
    const { data } = await supabase
        .from('external_source_sync_events')
        .select('id')
        .eq('league_id', leagueId)
        .order('id', { ascending: false })
        .limit(1);
    return (data && data.length) ? data[0].id : 0;
}

/**
 * After a "Run now" dispatch, poll external_source_sync_status() and log each
 * stage in plain language. Returns on accepted/timeout; throws (with
 * .rejectedCode) on rejection so the caller logs a red line.
 */
export async function pollSyncDispatch(leagueId, logger) {
    const DEADLINE_MS = 30000;
    const INTERVAL_MS = 2000;
    const start = Date.now();
    let waitingLogged = false;
    while (Date.now() - start < DEADLINE_MS) {
        await new Promise(r => setTimeout(r, INTERVAL_MS));
        const { data, error } = await supabase.rpc('external_source_sync_status', { p_league_id: leagueId });
        if (error) {
            logger.log('Sync started. Results will appear in Historical Changes shortly.', 'success');
            return false;
        }
        const stage = data && data.stage;
        if (stage === 'accepted') {
            logger.log('The site accepted the request — the sync is now running.', 'success');
            return true;
        }
        if (stage === 'rejected') {
            const e = new Error('rejected');
            e.rejectedCode = data.status_code;
            e.rejectedDetail = data.error;
            throw e;
        }
        if (!waitingLogged) { logger.log('Waiting for the site to respond…', 'info'); waitingLogged = true; }
    }
    logger.log('Still waiting — the site is slow to respond. You can leave this page; results will show in Historical Changes.', 'info');
    return false;
}

/**
 * Follow an Add New League "Fetch from Source" request (sql/source_roster_fetch.sql)
 * from its dispatch to its result, logging each step in plain language — the
 * roster-fetch counterpart of pollSyncDispatch + streamSyncEvents. The job
 * reports into the request row itself (the league it reads does not exist here
 * yet, so it has no league_id to log events under).
 *
 * Hooks advance the caller's stage timers: `onAccepted` when GitHub took the
 * dispatch, `onRunning` when the job opened the league. `aliveAt()` is the time
 * of the run's last SITE-level line (connecting / signing in): as in
 * streamSyncEvents, the silence timer counts from it, because a runner takes a
 * minute to boot before the job can say anything.
 *
 * Resolves to the final status object (`status` 'done' with `players`, or
 * 'error' with `message`), or null when it gave up (already logged). Throws
 * (with .rejectedCode) when GitHub refused the dispatch, like pollSyncDispatch.
 */
export async function followRosterRequest(requestId, logger, {
    onAccepted = () => {}, onRunning = () => {}, aliveAt = () => 0,
} = {}) {
    const INTERVAL_MS = 2500;
    const DISPATCH_MS = 30000;      // GitHub answers a dispatch within seconds
    const SILENT_MS = 90000;        // accepted, but no sign of life for this long
    const DEADLINE_MS = 4 * 60 * 1000;
    const start = Date.now();
    let accepted = false;
    let running = false;
    let waitingLogged = false;
    let lastMessage = null;
    while (Date.now() - start < DEADLINE_MS) {
        await new Promise(r => setTimeout(r, INTERVAL_MS));
        const { data, error } = await supabase.rpc('source_roster_status', { p_id: requestId });
        if (error) throw error;
        if (!data || data.stage === 'none') throw new Error('roster request not found');
        // The job's word is final whatever the dispatch bookkeeping says (pg_net's
        // response row can lag behind, or be gone).
        if (data.status === 'done' || data.status === 'error') return data;

        if (!accepted) {
            if (data.stage === 'rejected') {
                const e = new Error('rejected');
                e.rejectedCode = data.status_code;
                e.rejectedDetail = data.error;
                throw e;
            }
            if (data.stage === 'accepted') {
                accepted = true;
                logger.log('The site accepted the request — the fetch is now running.', 'success');
                onAccepted();
            } else if (Date.now() - start > DISPATCH_MS) {
                logger.log("The site didn't respond to the request. Try again in a moment.", 'error');
                return null;
            } else if (!waitingLogged) {
                logger.log('Waiting for the site to respond…', 'info');
                waitingLogged = true;
            }
        }

        if (data.status === 'running' && !running) { running = true; onRunning(); }
        // The job's own progress lines ("Opening …", "Read 24 players — checking
        // their flags…") — each shown once. Its text names the source league the
        // admin typed, so it is escaped like any other typed value.
        if (data.message && data.message !== lastMessage) {
            lastMessage = data.message;
            logger.log(escHtml(data.message), 'info');
        }
        if (accepted && !running && Date.now() - Math.max(start, aliveAt() || 0) > SILENT_MS) {
            logger.log("No progress was reported — the fetch likely failed to start. Check the GitHub Actions run.", 'error');
            return null;
        }
    }
    logger.log('The fetch is taking much longer than usual — try again in a few minutes.', 'error');
    return null;
}

/** Text → HTML, safe in element content and in a double-quoted attribute. */
function escHtml(str) {
    const d = document.createElement('div');
    d.textContent = str == null ? '' : String(str);
    return d.innerHTML.replace(/"/g, '&quot;');
}

/**
 * Live-stream the job's progress events into the log until a terminal event
 * ("Sync complete" / an error line) arrives or the deadline hits. `sinceId`
 * scopes to events from this run.
 *
 * `aliveAt()` returns the timestamp of the last SITE-level event (connecting /
 * signing in). The silence timer is measured from THAT, not from dispatch: GitHub
 * Actions routinely takes 40-60s just to boot the runner, so a fixed deadline from
 * dispatch declared "the sync failed to start" at the very moment the job began —
 * while the site-level log was visibly streaming progress. Any sign of life from
 * the run resets the clock; only a run that says nothing at all trips it.
 */
export async function streamSyncEvents(leagueId, sinceId, logger, { stopWhen = () => false, aliveAt = () => 0 } = {}) {
    const DEADLINE_MS = 4 * 60 * 1000;
    const INTERVAL_MS = 3000;
    const SILENT_MS = 90000; // no per-league news AND no sign of life for this long
    let lastId = sinceId;
    let anySeen = false;
    const start = Date.now();
    while (Date.now() - start < DEADLINE_MS) {
        // A site-level failure (e.g. couldn't sign in) means no per-league data
        // will ever come — stop quietly instead of waiting out the silent timeout.
        if (stopWhen()) return;
        await new Promise(r => setTimeout(r, INTERVAL_MS));
        const { data, error } = await supabase
            .from('external_source_sync_events')
            .select('id, level, message')
            .eq('league_id', leagueId)
            .gt('id', lastId)
            .order('id', { ascending: true })
            .limit(50);
        if (error) return; // events table not available — stop quietly
        for (const ev of (data || [])) {
            lastId = ev.id;
            anySeen = true;
            logger.log(ev.message, ev.level);
            if (ev.level === 'error' || /sync complete/i.test(ev.message)) return;
        }
        const lastSignOfLife = Math.max(start, aliveAt() || 0);
        if (!anySeen && !stopWhen() && Date.now() - lastSignOfLife > SILENT_MS) {
            logger.log("No progress was reported — the sync likely failed to start, or the server can't post updates. Check the GitHub Actions run.", 'error');
            return;
        }
    }
    logger.log('Still running — you can leave this page; the log updates on your next visit.', 'info');
}

/** Newest SITE-level event id (league_id IS NULL) — anchor for streamSiteEvents. */
export async function latestSiteEventId() {
    const { data } = await supabase
        .from('external_source_sync_events')
        .select('id')
        .is('league_id', null)
        .order('id', { ascending: false })
        .limit(1);
    return (data && data.length) ? data[0].id : 0;
}

/**
 * Stream SITE-level events (league_id IS NULL) — the run's shared connection /
 * login story — into one logger (the global Run Now log). These are authored
 * once per run by the job, never per league. Stops when `stopWhen()` becomes
 * true (the per-league streams finished) or on the first error-level line, which
 * also calls `onError()` so the caller can abort the league streams.
 */
export async function streamSiteEvents(sinceId, logger, { stopWhen = () => false, onError = () => {}, onAlive = () => {} } = {}) {
    const DEADLINE_MS = 4 * 60 * 1000;
    const INTERVAL_MS = 3000;
    let lastId = sinceId;
    const start = Date.now();
    while (Date.now() - start < DEADLINE_MS) {
        await new Promise(r => setTimeout(r, INTERVAL_MS));
        const { data, error } = await supabase
            .from('external_source_sync_events')
            .select('id, level, message')
            .is('league_id', null)
            .gt('id', lastId)
            .order('id', { ascending: true })
            .limit(50);
        if (error) return; // events table not available — stop quietly
        let sawError = false;
        for (const ev of (data || [])) {
            lastId = ev.id;
            logger.log(ev.message, ev.level);
            // Any site-level line proves the run is alive — it keeps the per-league
            // streams from wrongly declaring "the sync failed to start".
            onAlive();
            if (ev.level === 'error') sawError = true;
        }
        if (sawError) { onError(); return; }
        if (stopWhen()) return;
    }
}

/** Load the most recent run's log lines for a league (persisted history). */
export async function loadRecentSyncEvents(leagueId, logger, max = DEFAULT_MAX) {
    const { data, error } = await supabase
        .from('external_source_sync_events')
        .select('id, level, message, created_at')
        .eq('league_id', leagueId)
        .order('created_at', { ascending: false })
        .limit(max);
    if (error || !data || data.length === 0) return;
    logger.clear();
    for (const ev of data.reverse()) logger.log(ev.message, ev.level, ev.created_at);
}

/**
 * Replay the LAST run's full log for a league — the league's own events plus that
 * same run's shared site-level (login/connection) lines — merged in chronological
 * order and stamped with each line's real time. Identical colours/wording/format
 * to Run Now, so an admin can see what happened behind the scenes and whether it
 * succeeded. "Last run" = the most recent run (scheduled or manual) that touched
 * this league; events aren't tagged by plan, so a league shared by two plans shows
 * the same last run under both.
 */
export async function loadLastRun(leagueId, logger, max = 40) {
    const { data: last } = await supabase
        .from('external_source_sync_events')
        .select('run_id')
        .eq('league_id', leagueId)
        .order('created_at', { ascending: false })
        .limit(1);
    if (!last || !last.length) { logger.clear(); logger.status('No runs recorded yet.', 'info'); return; }

    const runId = last[0].run_id;
    if (!runId) return loadRecentSyncEvents(leagueId, logger, max); // legacy rows without a run id

    const [own, site] = await Promise.all([
        supabase.from('external_source_sync_events')
            .select('level, message, created_at').eq('run_id', runId).eq('league_id', leagueId),
        supabase.from('external_source_sync_events')
            .select('level, message, created_at').eq('run_id', runId).is('league_id', null),
    ]);
    const rows = [...(own.data || []), ...(site.data || [])]
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

    logger.clear();
    if (!rows.length) { logger.status('No activity recorded for the last run.', 'info'); return; }
    for (const ev of rows.slice(-max)) logger.log(ev.message, ev.level, ev.created_at);
}

// ── Log hide/show (persisted) ──────────────────────────────────────────────
// Any sync log block (a Run Now report, a plan's last-run panel, Add New
// League's Fetch from Source log) can be
// collapsed. The choice sticks per block via localStorage, so a log the admin
// hid stays hidden across visits.
const LOG_HIDDEN_KEY = 'bgsync-log-hidden';

function logHiddenSet() {
    try { return new Set(JSON.parse(localStorage.getItem(LOG_HIDDEN_KEY) || '[]')); }
    catch { return new Set(); }
}
function setLogHidden(key, hidden) {
    const s = logHiddenSet();
    if (hidden) s.add(key); else s.delete(key);
    try { localStorage.setItem(LOG_HIDDEN_KEY, JSON.stringify([...s])); } catch { /* ignore */ }
}

/**
 * Wrap a log block in a header toggle that hides/shows the body. `key` persists
 * the collapsed state; `titleHTML` is the header label (may contain markup).
 */
export function collapsibleLogHTML(key, titleHTML, bodyHTML) {
    return `
        <div class="sync-log-collapsible" data-log-key="${escHtml(key)}">
            <button type="button" class="sync-log-toggle" aria-expanded="true">
                <span class="sync-log-caret">&#9662;</span>
                <span class="sync-log-title">${titleHTML}</span>
                <span class="sync-log-hint">Hide</span>
            </button>
            <div class="sync-log-body">${bodyHTML}</div>
        </div>`;
}

/** Apply persisted hide state + wire the toggle for every log block. */
export function wireLogCollapse(container) {
    const hidden = logHiddenSet();
    container.querySelectorAll('.sync-log-collapsible').forEach((wrap) => {
        if (wrap.dataset.logWired) return; // idempotent — safe to re-call after Add Plan
        wrap.dataset.logWired = '1';
        const key = wrap.dataset.logKey;
        const body = wrap.querySelector(':scope > .sync-log-body');
        const btn = wrap.querySelector(':scope > .sync-log-toggle');
        if (!body || !btn) return;
        const caret = btn.querySelector('.sync-log-caret');
        const hint = btn.querySelector('.sync-log-hint');
        const apply = (isHidden) => {
            body.hidden = isHidden;
            wrap.classList.toggle('is-collapsed', isHidden);
            if (caret) caret.innerHTML = isHidden ? '&#9656;' : '&#9662;';
            if (hint) hint.textContent = isHidden ? 'Show' : 'Hide';
            btn.setAttribute('aria-expanded', String(!isHidden));
        };
        apply(hidden.has(key));
        btn.addEventListener('click', () => {
            const next = !body.hidden;
            apply(next);
            setLogHidden(key, next);
        });
    });
}
