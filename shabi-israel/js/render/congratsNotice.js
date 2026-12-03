/**
 * congratsNotice.js — "Congratulations to the champions" notice.
 *
 * A modal in the same family as the UBC announcement (promoNotice.js): it
 * congratulates the winner of every league that ENDED in the current or the
 * previous month (Israel calendar). Several leagues → one notice listing every
 * winner, each under its league's name and type pill. For each league the
 * notice first says the league HAS ENDED, and only then names who won it.
 *
 * Designed in `congrats-lab.html` (the Congrats Lab), which imports this exact
 * module — what is previewed there is what ships.
 *
 * ── THE TWO FILES ───────────────────────────────────────────────────────────
 *   assets/congrats/congrats-config.json   design + copy, written by the lab's
 *                                          "Save to site". The copy lives in the
 *                                          config here (unlike the promo) because
 *                                          the lab is where it is edited.
 *   this file                              defaults, markup, CSS, confetti and
 *                                          the rules about WHEN it may appear.
 *
 * ── SHOW-ONCE ───────────────────────────────────────────────────────────────
 * Closing it stores the SET of leagues it congratulated (their ids) in one
 * localStorage key. It comes back only when that set changes — i.e. when
 * another league ends — so a visitor sees each round of congratulations once
 * per device, and a new champion is never hidden behind an old dismissal.
 *
 * Mounted from js/analytics.js (app pages only), next to the promo; recorded
 * like the promo — see "Analytics" below.
 */

import { getPopupLang, setPopupLang, LANG_FLAGS } from '../utils/popupLang.js';
import { flagUrl, getFlagCode } from '../utils/helpers.js';
import { escapeHtml } from '../utils/sanitize.js';
import { TIER_COLORS } from '../data/titleConstants.js';
import { buildHeaderTitles } from './playerHeader.js';
import { leagueDateWindow, LEAGUE_TIME_ZONE } from '../compute/leagueDuration.js';
import { leagueTypeLabel } from '../compute/leagueTypes.js';
import { displayPlayerName } from '../utils/nameDisplay.js';

export const CONGRATS_CONFIG_PATH = 'assets/congrats/congrats-config.json';
export const CONGRATS_STORAGE_KEY = 'shabi-congrats-config';   // lab draft
export const CONGRATS_SEEN_KEY = 'shabi-congrats-seen';         // league-id set
/** The notice congratulates at most this many leagues (newest first). */
export const MAX_CHAMPIONS = 5;

/* ── Copy (defaults; the lab edits it into the config) ───────────────────── */

export const DEFAULT_COPY = {
    en: {
        eyebrow: 'League champions',
        titleOne: 'Congratulations to our champion!',
        titleMany: 'Congratulations to our champions!',
        lead: 'The season’s results are in.',
        ended: 'has ended',
        endedOn: 'Ended on',
        winner: 'The winner:',
        close: 'Close',
    },
    he: {
        eyebrow: 'אלופי הליגות',
        titleOne: 'מזל טוב לאלוף!',
        titleMany: 'מזל טוב לאלופים!',
        lead: 'התוצאות נקבעו — ואלה הזוכים.',
        ended: 'הסתיימה',
        endedOn: 'הסתיימה ב-',
        winner: 'הזוכה:',
        close: 'סגירה',
    },
};

/* ── Design options ──────────────────────────────────────────────────────── */

export const VARIANTS = [
    { id: 'spotlight', label: 'A · Spotlight', art: true  },
    { id: 'hero',      label: 'B · Hero',      art: true  },
    { id: 'trophy',    label: 'C · Trophy cards', art: true },
    { id: 'marquee',   label: 'D · Marquee',   art: false },
];

export const ART = [
    { id: 'champion', label: 'Champion (generated)', url: 'assets/congrats/congrats-bg.svg' },
    { id: 'ubc',      label: 'UBC photo',            url: 'assets/promo/UBC_champ.jpg' },
    { id: 'sunset',   label: 'Sunset gradient',
      css: 'radial-gradient(120% 90% at 50% 88%, #f2a03c 0%, #d4593a 30%, #8e3b63 58%, #3b2a58 82%, #241d3f 100%)' },
    { id: 'felt',     label: 'Felt',
      css: 'radial-gradient(90% 120% at 22% 8%, color-mix(in srgb, var(--color-accent) 70%, #000) 0%, var(--header-bg) 72%)' },
];

export const TREATMENTS = [
    { id: 'none',    label: 'Raw',     blend: 'normal',     filter: 'none' },
    { id: 'tint',    label: 'Tint',    blend: 'color',      filter: 'saturate(.9)' },
    { id: 'duotone', label: 'Duotone', blend: 'color',      filter: 'grayscale(1) contrast(1.12)' },
    { id: 'wash',    label: 'Wash',    blend: 'soft-light', filter: 'none' },
];

export const ART_POSITIONS = [
    { id: 'top',    label: 'Top',    css: 'center 0%' },
    { id: 'upper',  label: 'Upper',  css: 'center 25%' },
    { id: 'center', label: 'Centre', css: 'center 50%' },
    { id: 'lower',  label: 'Lower',  css: 'center 75%' },
    { id: 'bottom', label: 'Bottom', css: 'center 100%' },
];

/** Text size of the whole card. 'l' is the original design; the others scale
 *  every font size in it (not the spacing) through --cg-fs. */
export const FONT_SIZES = [
    { id: 'l', label: 'Large',  scale: 1 },
    { id: 'm', label: 'Medium', scale: .9 },
    { id: 's', label: 'Small',  scale: .8 },
];

export const CONFETTI_PALETTES = [
    { id: 'gold',    label: 'Gold',    colors: ['#f7d57a', '#e9b443', '#fff2c4', '#c9952e', '#ffffff', '#ffcf5a'] },
    { id: 'festive', label: 'Festive', colors: ['#f43f5e', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#facc15', '#ffffff'] },
    { id: 'ubc',     label: 'UBC',     colors: ['#a78bfa', '#c4b5fd', '#7c3aed', '#f7d57a', '#ffffff', '#f472b6'] },
    { id: 'theme',   label: 'Theme',   colors: null },   // read from the page tokens
];

export const DEFAULT_CONFIG = {
    variant: 'spotlight',
    art: 'champion',
    treat: 'none',
    mix: 35,
    artPos: 'top',
    top: false,
    backdrop: true,
    flags: true,
    stat: true,
    endDate: true,              // the league's last day beside "has ended"
    fontSize: 'l',              // 'l' (the original), 'm', 's'
    lookbackMonths: 1,          // 0 = this month only, 1 = this + last month
    confetti: {
        on: true,
        palette: 'gold',
        density: 90,            // pieces on screen at once
        speed: 1,               // 0.4 … 2
        layer: 'behind',        // 'behind' the text, or 'front' of it
        scope: 'card',          // inside the card, or across the whole 'screen'
        burst: true,            // an opening burst before the steady fall
    },
    copy: DEFAULT_COPY,
};

/* ── Which leagues qualify ───────────────────────────────────────────────── */

const _israelYM = new Intl.DateTimeFormat('en-CA', {
    timeZone: LEAGUE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
const monthIndex = (y, m) => y * 12 + m;   // m: 1-12

/** A league's last day as { y, m, d } — its calendar window's end, or (for an
 *  unlimited league) the day of its last data change. null = unknown. */
export function leagueEndDay(league) {
    const w = leagueDateWindow(league.params);
    if (w) return { y: w.end.getFullYear(), m: w.end.getMonth() + 1, d: w.end.getDate() };
    if (league.lastModified) {
        const [y, m, d] = _israelYM.format(new Date(league.lastModified)).split('-').map(Number);
        return { y, m, d };
    }
    return null;
}

/**
 * The champions to congratulate: one per league that is finished (not
 * Running), visible, has a leader with games played, and ended in the current
 * Israel month or up to `lookbackMonths` before it. Newest first.
 *
 * `leagues` = crossLeague.loadAllLeagues() entries. `meta` = players metadata.
 */
export function findRecentChampions(leagues, meta = {}, { now = new Date(), lookbackMonths = 1, ignoreDates = false } = {}) {
    const [ty, tm] = _israelYM.format(now).split('-').map(Number);
    const today = monthIndex(ty, tm);
    const out = [];
    for (const l of leagues || []) {
        if (!l || l.params?.Hidden || l.params?.Running === true) continue;
        const leader = l.rankings?.[0];
        if (!leader || !(leader.games > 0)) continue;
        const end = leagueEndDay(l);
        if (!end) continue;
        const age = today - monthIndex(end.y, end.m);
        if (!ignoreDates && (age < 0 || age > lookbackMonths)) continue;
        const player = leader.player;
        out.push({
            leagueId: l.id,
            leagueTitle: l.title || l.id,
            leagueType: l.leagueType || 'doubling',
            end,
            player,
            name: displayPlayerName(player, meta[player]),
            flag: getFlagCode(player, l.params?.CustomFlags),
            titles: buildHeaderTitles(meta[player] || null),
            stat: statFor(l.leagueType, leader),
        });
    }
    out.sort(byPriority);
    return out.slice(0, MAX_CHAMPIONS);
}

/**
 * LAB ONLY — `count` (1-5) invented champions built from REAL data: real
 * leagues, cycling through the league types present (Doubling → UBC → Regular)
 * so the pills differ, and a RANDOM real player of each league as its "winner".
 * Each player carries his title chip(s) from players_metadata and the flag he
 * played THAT league under (the league's CustomFlags) — exactly what the real
 * notice would show for him. Each league keeps its REAL end date, so a sample
 * may name a month outside the live window — it is a sample of the layout.
 * `rng` is injectable so the lab's "Randomise" can reseed.
 */
export function sampleChampions(leagues, meta = {}, count = 3, { rng = Math.random, now = new Date(), titledShare = .5 } = {}) {
    const pool = (leagues || []).filter((l) => l && !l.params?.Hidden
        && (l.rankings || []).some((r) => r.games > 0));
    const byType = new Map();
    for (const l of pool) {
        const t = l.leagueType || 'doubling';
        if (!byType.has(t)) byType.set(t, []);
        byType.get(t).push(l);
    }
    const order = ['doubling', 'ubc', 'regular'].filter((t) => byType.has(t))
        .concat([...byType.keys()].filter((t) => !['doubling', 'ubc', 'regular'].includes(t)));
    if (!order.length) return [];

    const pick = (arr) => arr[Math.floor(rng() * arr.length)];
    const shuffledOrder = [...order].sort(() => rng() - .5);
    const [ty, tm, td] = _israelYM.format(now).split('-').map(Number);
    const used = new Set();
    const usedPlayers = new Set();
    const out = [];
    const n = Math.max(1, Math.min(MAX_CHAMPIONS, count));
    for (let i = 0; i < n; i++) {
        const type = shuffledOrder[i % shuffledOrder.length];
        // Prefer an unused league of this type; once a type runs out, any
        // unused league; only when every league is used, a repeat.
        const sameType = byType.get(type).filter((l) => !used.has(l.id));
        const anyUnused = pool.filter((l) => !used.has(l.id));
        const l = pick(sameType.length ? sameType : anyUnused.length ? anyUnused : pool);
        used.add(l.id);
        const played = l.rankings.filter((r) => r.games > 0);
        const fresh = played.filter((r) => !usedPlayers.has(r.player));
        const base = fresh.length ? fresh : played;
        // A share of the picks is drawn from TITLED players, so the title chip
        // is actually exercised; the rest from anyone who played the league.
        const titled = base.filter((r) => buildHeaderTitles(meta[r.player] || null).length);
        const row = pick(titled.length && rng() < titledShare ? titled : base);
        usedPlayers.add(row.player);
        const end = leagueEndDay(l) || { y: ty, m: tm, d: td };   // the league's REAL last day
        out.push({
            leagueId: `${l.id}#sample${i}`,
            leagueTitle: l.title || l.id,
            leagueType: l.leagueType || 'doubling',
            end,
            player: row.player,
            name: displayPlayerName(row.player, meta[row.player]),
            flag: getFlagCode(row.player, l.params?.CustomFlags),
            titles: buildHeaderTitles(meta[row.player] || null),
            stat: statFor(l.leagueType, row),
        });
    }
    out.sort(byPriority);
    return out;
}

/**
 * The order the notice lists champions in, top to bottom: Doubling leagues,
 * then UBC, then every other type; within a type, the newest ending first.
 * It is applied BEFORE the cut to MAX_CHAMPIONS, so a Doubling league is
 * never dropped to make room for a newer league of another type.
 */
export const TYPE_PRIORITY = ['doubling', 'ubc'];
const typeRank = (t) => { const i = TYPE_PRIORITY.indexOf(t || 'doubling'); return i < 0 ? TYPE_PRIORITY.length : i; };
export const byPriority = (a, b) => (typeRank(a.leagueType) - typeRank(b.leagueType))
    || (b.end.y - a.end.y) || (b.end.m - a.end.m) || (b.end.d - a.end.d);

/** The figure the league RANKS by, so the stat shown is the one that won it. */
function statFor(type, r) {
    if (type === 'ubc' && r.avgPoints != null) return { en: `${(+r.avgPoints).toFixed(2)} avg pts`, he: `${(+r.avgPoints).toFixed(2)} נק׳ בממוצע` };
    if (type === 'regular') return { en: `${r.wins} wins`, he: `${r.wins} ניצחונות` };
    if (r.winRate != null) {
        const pct = Math.round(r.winRate > 1 ? r.winRate : r.winRate * 100);
        return { en: `${pct}% wins · ${r.games} matches`, he: `${pct}% ניצחונות · ${r.games} משחקים` };
    }
    return null;
}

export const championsSignature = (champs) => champs.map((c) => c.leagueId).sort().join('|');

// The device remembers every league whose champion it has SHOWN (not only the
// last set): a notice already seen never comes back because the order changed,
// a league aged out of the window, or the page was left without closing it.
// Only a league this device has not shown yet brings the notice back.
// (The stored value used to be one pipe-joined set; it reads the same way.)
const seenIds = () => {
    try { return new Set((localStorage.getItem(CONGRATS_SEEN_KEY) || '').split('|').filter(Boolean)); }
    catch { return new Set(); }
};

export function wasSeen(champs) {
    try { const seen = seenIds(); return champs.every((c) => seen.has(c.leagueId)); }
    catch { return false; }
}
export function markSeen(champs) {
    const ids = [...seenIds(), ...champs.map((c) => c.leagueId)];
    try { localStorage.setItem(CONGRATS_SEEN_KEY, [...new Set(ids)].slice(-60).join('|')); } catch { /* private mode */ }
}

/* ── Config ──────────────────────────────────────────────────────────────── */

export function mergeConfig(cfg) {
    const c = cfg || {};
    return {
        ...DEFAULT_CONFIG, ...c,
        confetti: { ...DEFAULT_CONFIG.confetti, ...(c.confetti || {}) },
        copy: {
            en: { ...DEFAULT_COPY.en, ...(c.copy?.en || {}) },
            he: { ...DEFAULT_COPY.he, ...(c.copy?.he || {}) },
        },
    };
}

export async function loadCongratsConfig() {
    let cfg = null;
    try {
        const res = await fetch(CONGRATS_CONFIG_PATH, { cache: 'no-store' });
        if (res.ok) cfg = await res.json();
    } catch { /* fall back to the draft */ }
    if (!cfg) {
        try { const d = localStorage.getItem(CONGRATS_STORAGE_KEY); if (d) cfg = JSON.parse(d); } catch { /* bad draft */ }
    }
    return mergeConfig(cfg);
}

/* ── Styles ──────────────────────────────────────────────────────────────── */
/* No backticks anywhere inside: the stylesheet is a template literal. */
const CSS = `
.cg-overlay {
    position: fixed; inset: 0; z-index: 4000;
    display: grid; place-items: center;
    padding: var(--space-md);
    /* The SAME light scrim as the UBC promo (promoNotice.js): the visitor must
       still see the site behind the card, or the notice reads as a new page. */
    background: rgba(0, 0, 0, .34);
    container-type: inline-size; container-name: vp;
}
.cg-overlay[data-anchor="top"] { place-items: start center; padding-top: 56px; }
.cg-screen-confetti { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 1; }

.cg {
    position: relative; z-index: 2;
    width: min(460px, 100%); max-height: 100%;
    display: flex; flex-direction: column; overflow: hidden;
    background: var(--color-surface); color: var(--color-text);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: 0 24px 70px rgba(0, 0, 0, .5);
    animation: cg-in .42s cubic-bezier(.2, .9, .3, 1.15) both;
    font-family: var(--font-main);
    /* Re-derived HERE rather than read as --color-inset: that token is computed
       once on :root, so under a theme set on a sub-tree (the lab's frames) it
       kept the light theme's value and the rows came out white on dark. */
    --cg-inset: color-mix(in srgb, var(--color-surface) 28%, var(--color-bg));
}
.cg[data-font="m"] { --cg-fs: .9; }
.cg[data-font="s"] { --cg-fs: .8; }
@keyframes cg-in { from { opacity: 0; transform: translateY(-12px) scale(.94); } }
@media (prefers-reduced-motion: reduce) { .cg { animation: none; } }
.cg-scroll { position: relative; z-index: 2; min-height: 0; overflow: hidden auto; }
.cg-confetti { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 1; }
.cg[data-confetti-layer="front"] .cg-confetti { z-index: 3; }

/* chrome: flags left, × right, never mirrored */
.cg-lang { position: absolute; top: 10px; left: 12px; z-index: 4; display: flex; gap: 5px; direction: ltr; }
.cg-lang button {
    width: 20px; height: 20px; padding: 0; display: inline-flex;
    border: 1px solid rgba(255,255,255,.55); border-radius: 50%;
    background: none; opacity: .55; cursor: pointer;
}
.cg-lang button.is-active { opacity: 1; border-color: #f7d57a; }
.cg-lang img { width: 100%; height: 100%; border-radius: 50%; object-fit: cover; pointer-events: none; }
.cg-x {
    position: absolute; top: 8px; right: 10px; z-index: 4;
    width: 30px; height: 30px; padding: 0; display: grid; place-items: center;
    font-size: calc(21px * var(--cg-fs, 1)); line-height: 1; border: 0; border-radius: 50%;
    background: rgba(0,0,0,.38); color: #fff; cursor: pointer; backdrop-filter: blur(3px);
}
.cg-x:hover { background: rgba(0,0,0,.62); }

/* artwork: image + theme hue + scrim (same three layers as the promo) */
.cg-art { position: relative; overflow: hidden; background: var(--art-fallback); background-size: cover; }
.cg-art-img { position: absolute; inset: 0; background-image: var(--art-image, none); background-size: cover; background-position: var(--art-pos, center); filter: var(--art-filter, none); }
.cg-art-hue { position: absolute; inset: 0; background: linear-gradient(140deg, var(--header-bg), var(--color-accent)); mix-blend-mode: var(--art-blend, color); opacity: var(--art-mix, 0); }
.cg-art-scrim { position: absolute; inset: 0; }

.cg-body { padding: 46px var(--space-lg) var(--space-sm); }
.cg[data-lang="he"] .cg-body, .cg[data-lang="he"] .cg-foot { direction: rtl; text-align: right; }
.cg-eyebrow {
    display: block; margin-bottom: 4px;
    font-size: calc(11px * var(--cg-fs, 1)); font-weight: 800; letter-spacing: .16em; text-transform: uppercase;
    color: #e9b443;
}
.cg-title { margin: 0 0 4px; font-size: calc(clamp(20px, 2.8cqw + 11px, 26px) * var(--cg-fs, 1)); font-weight: 850; line-height: 1.2; }
.cg-lead { margin: 0 0 var(--space-sm); font-size: calc(13.5px * var(--cg-fs, 1)); line-height: 1.5; color: var(--color-text-secondary); }

/* one league = ENDED line first, then the winner */
.cg-list { display: flex; flex-direction: column; gap: 10px; margin: var(--space-sm) 0 0; padding: 0; list-style: none; }
.cg-item {
    padding: 10px 12px 11px;
    border-radius: var(--radius-md, 10px);
    background: var(--cg-inset);
    border-inline-start: 3px solid #e9b443;
}
.cg-ended { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; font-size: calc(13px * var(--cg-fs, 1)); color: var(--color-text-secondary); }
.cg-league { font-weight: 700; color: var(--color-text); }
.cg-ended .league-type-pill { font-size: .78em; padding: .1em .75em; }
.cg-ended-word { font-weight: 600; }
.cg-ended-date { font-size: calc(11.5px * var(--cg-fs, 1)); color: var(--color-text-muted); }
.cg-winner { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-top: 7px; }
.cg-winner-label { font-size: calc(12.5px * var(--cg-fs, 1)); color: var(--color-text-muted); }
.cg-id { display: inline-flex; flex-wrap: wrap; align-items: center; gap: .3em .4em; direction: ltr; min-width: 0; max-width: 100%; }
.cg-trophy { font-size: calc(18px * var(--cg-fs, 1)); line-height: 1; filter: drop-shadow(0 1px 2px rgba(0,0,0,.35)); }
.cg-flag { height: 1.15em; width: auto; border-radius: .15em; vertical-align: middle; }
.cg-name {
    font-size: calc(17px * var(--cg-fs, 1)); font-weight: 850;
    background: linear-gradient(90deg, #b07a1c, #f7d57a 40%, #fff2c4 50%, #e9b443 62%, #b07a1c);
    background-size: 200% 100%;
    -webkit-background-clip: text; background-clip: text; color: transparent;
    animation: cg-shine 3.2s linear infinite;
}
/* On a light surface the bright stops vanish: a deeper gold there. Spotlight
   and the marquee band sit on a dark ground and keep the bright one. */
.cg[data-variant="hero"] .cg-name, .cg[data-variant="trophy"] .cg-name, .cg[data-variant="marquee"] .cg-name {
    background-image: linear-gradient(90deg, #7a4e0c, #b8820f 40%, #e0a92a 50%, #b8820f 62%, #7a4e0c);
}
@keyframes cg-shine { to { background-position: -200% 0; } }
@media (prefers-reduced-motion: reduce) { .cg-name { animation: none; } }
.cg-chip { display: inline-flex; align-items: center; gap: .35em; font-size: calc(11px * var(--cg-fs, 1)); font-weight: 700; padding: .2em .6em; border-radius: .4em; white-space: nowrap; }
.cg-stat { font-size: calc(12px * var(--cg-fs, 1)); color: var(--color-text-muted); font-variant-numeric: tabular-nums; }

.cg-foot { position: relative; z-index: 2; display: flex; justify-content: center; padding: var(--space-sm) var(--space-lg) var(--space-md); }
.cg-close {
    padding: .62em 2.2em; font: inherit; font-size: calc(14px * var(--cg-fs, 1)); font-weight: 800;
    color: #2a1a06; background: linear-gradient(180deg, #ffe7a3, #e9b443);
    border: 1px solid #b88424; border-radius: var(--radius-full); cursor: pointer;
    box-shadow: 0 4px 14px rgba(233, 180, 67, .35);
}
.cg-close:hover { filter: brightness(1.07); }
.cg-close:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }

/* 4-5 leagues: tighter rows so the card stays one screen tall */
.cg[data-count="4"] .cg-list, .cg[data-count="5"] .cg-list { gap: 7px; }
.cg[data-count="4"] .cg-item, .cg[data-count="5"] .cg-item { padding: 7px 11px 8px; }
.cg[data-count="4"] .cg-winner, .cg[data-count="5"] .cg-winner { margin-top: 4px; }
.cg[data-count="4"] .cg-name, .cg[data-count="5"] .cg-name { font-size: calc(15.5px * var(--cg-fs, 1)); }
.cg[data-count="5"][data-variant="spotlight"] .cg-body,
.cg[data-count="4"][data-variant="spotlight"] .cg-body { padding-top: 150px; }

/* ══ A · Spotlight — the whole card is the artwork ═════════════════════════ */
.cg[data-variant="spotlight"] { border-color: rgba(233,180,67,.45); }
.cg[data-variant="spotlight"] > .cg-art { position: absolute; inset: 0; z-index: 0; }
.cg[data-variant="spotlight"] .cg-art-scrim {
    background: linear-gradient(to bottom,
        color-mix(in srgb, var(--header-bg) 10%, transparent) 0%,
        color-mix(in srgb, var(--header-bg) 30%, transparent) 30%,
        color-mix(in srgb, var(--header-bg) 88%, transparent) 55%,
        color-mix(in srgb, var(--header-bg) 96%, transparent) 100%);
}
.cg[data-variant="spotlight"] .cg-body { padding-top: 210px; }
.cg[data-variant="spotlight"] .cg-title { color: #fff; text-shadow: 0 2px 12px rgba(0,0,0,.45); }
.cg[data-variant="spotlight"] .cg-lead,
.cg[data-variant="spotlight"] .cg-ended,
.cg[data-variant="spotlight"] .cg-winner-label,
.cg[data-variant="spotlight"] .cg-stat,
.cg[data-variant="spotlight"] .cg-ended-date { color: rgba(255,255,255,.78); }
.cg[data-variant="spotlight"] .cg-league { color: #fff; }
.cg[data-variant="spotlight"] .cg-item { background: rgba(0,0,0,.32); backdrop-filter: blur(4px); }
@container vp (max-width: 560px) { .cg[data-variant="spotlight"] .cg-body { padding-top: 190px; } }

/* ══ B · Hero — artwork band on top, list on the surface ═══════════════════ */
.cg[data-variant="hero"] .cg-art { aspect-ratio: 16 / 9; }
.cg[data-variant="hero"] .cg-art-scrim { background: linear-gradient(to bottom, transparent 60%, var(--color-surface)); }
.cg[data-variant="hero"] .cg-body { padding-top: var(--space-xs, 4px); }

/* ══ C · Trophy cards — a gallery of champions ═════════════════════════════ */
.cg[data-variant="trophy"] { width: min(620px, 100%); }
.cg[data-variant="trophy"] .cg-art { height: 150px; }
.cg[data-variant="trophy"] .cg-art-scrim { background: linear-gradient(to bottom, transparent 40%, var(--color-surface)); }
.cg[data-variant="trophy"] .cg-body { padding-top: 0; text-align: center !important; }
.cg[data-variant="trophy"] .cg-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 10px; }
.cg[data-variant="trophy"] .cg-item {
    border-inline-start: 0; border: 1px solid rgba(233,180,67,.55);
    background: linear-gradient(180deg, color-mix(in srgb, #e9b443 12%, var(--color-surface)), var(--cg-inset));
    text-align: center; padding: 12px 10px 13px;
}
.cg[data-variant="trophy"] .cg-ended, .cg[data-variant="trophy"] .cg-winner { justify-content: center; }
.cg[data-variant="trophy"] .cg-winner { flex-direction: column; gap: 4px; }
.cg[data-variant="trophy"] .cg-trophy { font-size: calc(26px * var(--cg-fs, 1)); }

/* ══ D · Marquee — no artwork, a gold typographic band ════════════════════ */
.cg-marquee {
    position: relative; padding: 46px var(--space-lg) 18px; text-align: center;
    background: radial-gradient(120% 140% at 50% 0%, color-mix(in srgb, #e9b443 35%, var(--header-bg)) 0%, var(--header-bg) 70%);
    color: var(--header-text); overflow: hidden;
}
.cg-marquee-cup { display: block; font-size: calc(46px * var(--cg-fs, 1)); line-height: 1; filter: drop-shadow(0 4px 10px rgba(0,0,0,.35)); }
.cg-marquee-word {
    display: block; margin: 6px 0 0;
    font-size: calc(clamp(26px, 5cqw + 10px, 36px) * var(--cg-fs, 1)); font-weight: 900; letter-spacing: .02em; line-height: 1.1;
    background: linear-gradient(180deg, #fff2c4, #e9b443 60%, #b07a1c);
    -webkit-background-clip: text; background-clip: text; color: transparent;
}
.cg[data-variant="marquee"] .cg-body { padding-top: var(--space-md); }
.cg[data-variant="marquee"] .cg-eyebrow { display: none; }
${Object.entries(TIER_COLORS).map(([tier, c]) => (
    `.cg-tier-${tier} { background: ${c.bg}; color: ${c.text};`
    + (tier === 'white' ? ` border: 1px solid ${c.border};` : '') + ` }`
)).join('\n')}
`;

export function injectCongratsStyles() {
    if (document.getElementById('congrats-notice-styles')) return;
    const s = document.createElement('style');
    s.id = 'congrats-notice-styles';
    s.textContent = CSS;
    document.head.appendChild(s);
}

/* ── Confetti ────────────────────────────────────────────────────────────── */

function paletteColors(id, host) {
    const p = CONFETTI_PALETTES.find((x) => x.id === id) || CONFETTI_PALETTES[0];
    if (p.colors) return p.colors;
    const cs = getComputedStyle(host);
    return ['--color-accent', '--lt-ubc-text', '--header-text', '--color-primary']
        .map((v) => cs.getPropertyValue(v).trim()).filter(Boolean).concat('#f7d57a', '#ffffff');
}

/**
 * Moving confetti on a canvas: an optional opening burst from the top, then a
 * steady fall that never ends while the canvas is on the page. Each piece
 * sways, spins and flips (a cosine on its height reads as a 3-D tumble).
 * Stops by itself when the canvas leaves the DOM. Returns stop().
 */
export function startConfetti(canvas, opts = {}) {
    const o = { ...DEFAULT_CONFIG.confetti, ...opts };
    const ctx = canvas.getContext('2d');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const colors = paletteColors(o.palette, canvas);
    const dpr = Math.min(devicePixelRatio || 1, 2);
    let W = 0, H = 0, raf = 0, stopped = false, last = performance.now();

    const size = () => {
        const r = canvas.getBoundingClientRect();
        W = r.width; H = r.height;
        canvas.width = Math.max(1, W * dpr); canvas.height = Math.max(1, H * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const ro = new ResizeObserver(size); ro.observe(canvas); size();

    const rnd = (a, b) => a + Math.random() * (b - a);
    const make = (burst) => {
        const shape = Math.random();
        const p = {
            x: burst ? W / 2 + rnd(-20, 20) : rnd(0, W),
            y: burst ? rnd(-10, H * .15) : rnd(-H * .3, -10),
            w: rnd(6, 11), h: rnd(3, 6),
            kind: shape < .62 ? 'rect' : shape < .85 ? 'circle' : 'ribbon',
            color: colors[(Math.random() * colors.length) | 0],
            rot: rnd(0, Math.PI * 2), vr: rnd(-4, 4),
            flip: rnd(0, Math.PI * 2), vf: rnd(4, 9),
            sway: rnd(0, Math.PI * 2), swayAmp: rnd(12, 34), swayF: rnd(.8, 1.8),
            vx: burst ? rnd(-260, 260) : 0, vy: burst ? rnd(-420, -120) : rnd(40, 90),
            fall: rnd(55, 105),
        };
        return p;
    };
    const pieces = [];
    const n = Math.max(0, Math.round(o.density));
    if (o.burst && !reduce) for (let i = 0; i < Math.round(n * .9); i++) pieces.push(make(true));
    for (let i = 0; i < n; i++) { const p = make(false); p.y = rnd(-H, H); pieces.push(p); }

    const draw = (p) => {
        ctx.save();
        ctx.translate(p.x + Math.sin(p.sway) * p.swayAmp, p.y);
        ctx.rotate(p.rot);
        ctx.scale(1, Math.cos(p.flip));
        ctx.fillStyle = p.color;
        if (p.kind === 'rect') ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        else if (p.kind === 'circle') { ctx.beginPath(); ctx.arc(0, 0, p.h * .8, 0, Math.PI * 2); ctx.fill(); }
        else { ctx.beginPath(); ctx.moveTo(-p.w, 0); ctx.quadraticCurveTo(0, -p.h * 2, p.w, 0); ctx.lineWidth = 2.2; ctx.strokeStyle = p.color; ctx.stroke(); }
        ctx.restore();
    };

    const frame = (t) => {
        if (stopped) return;
        if (!canvas.isConnected) { stop(); return; }
        const dt = Math.min(.05, (t - last) / 1000) * o.speed; last = t;
        ctx.clearRect(0, 0, W, H);
        for (let i = pieces.length - 1; i >= 0; i--) {
            const p = pieces[i];
            if (p.vx || p.vy < p.fall) {            // burst: decelerate into the fall
                p.vx *= Math.pow(.15, dt); p.vy += 520 * dt;
                if (p.vy > p.fall) p.vy = p.fall;
            }
            p.x += p.vx * dt; p.y += p.vy * dt;
            p.rot += p.vr * dt; p.flip += p.vf * dt; p.sway += p.swayF * dt;
            if (p.y > H + 20) {
                if (pieces.length > n) { pieces.splice(i, 1); continue; }   // burst extras retire
                Object.assign(p, make(false), { y: -10 });
            }
            draw(p);
        }
        raf = requestAnimationFrame(frame);
    };

    function stop() { stopped = true; cancelAnimationFrame(raf); ro.disconnect(); }
    if (reduce) { for (const p of pieces) draw(p); }      // a still scatter, no motion
    else raf = requestAnimationFrame(frame);
    return stop;
}

/* ── The modal ───────────────────────────────────────────────────────────── */

const MONTHS = {
    en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    he: ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'],
};
const endText = (end, lang) => lang === 'he'
    ? `${end.d} ב${MONTHS.he[end.m - 1]} ${end.y}`
    : `${end.d} ${MONTHS.en[end.m - 1]} ${end.y}`;

function itemHtml(c, t, lang, cfg) {
    const chips = (c.titles || []).map((ti) =>
        `<span class="cg-chip cg-tier-${ti.tier}" title="${escapeHtml(ti.tooltip || ti.label)}"><span>${ti.icon}</span>${escapeHtml(ti.label)}</span>`).join('');
    const stat = cfg.stat && c.stat ? `<span class="cg-stat">${escapeHtml(c.stat[lang] || c.stat.en)}</span>` : '';
    return `
    <li class="cg-item">
        <div class="cg-ended">
            <span class="cg-league">${escapeHtml(c.leagueTitle)}</span>
            <span class="league-type-pill type-${escapeHtml(c.leagueType)}">${escapeHtml(leagueTypeLabel(c.leagueType))}</span>
            <span class="cg-ended-word">${escapeHtml(t.ended)}</span>
            ${cfg.endDate ? `<span class="cg-ended-date">· ${escapeHtml(endText(c.end, lang))}</span>` : ''}
        </div>
        <div class="cg-winner">
            <span class="cg-winner-label">${escapeHtml(t.winner)}</span>
            <span class="cg-id">
                <span class="cg-trophy" aria-hidden="true">🏆</span>
                <img class="cg-flag" src="${flagUrl(c.flag)}" alt="${escapeHtml(c.flag)}">
                <span class="cg-name">${escapeHtml(c.name)}</span>
                ${chips}
            </span>
            ${stat}
        </div>
    </li>`;
}

/**
 * Build the notice as a detached overlay. `onExit(reason)` — 'close' (the
 * button), 'x', 'backdrop' (the keys of CONGRATS_TRACK). The caller decides what that means.
 */
export function buildCongratsModal(cfg, { champions = [], lang = getPopupLang(), onExit, onLang } = {}) {
    cfg = mergeConfig(cfg);
    const t = cfg.copy[lang] || cfg.copy.en;
    const variant = VARIANTS.find((v) => v.id === cfg.variant) || VARIANTS[0];
    const art = variant.art ? ART.find((a) => a.id === cfg.art) : null;
    const treat = TREATMENTS.find((x) => x.id === cfg.treat) || TREATMENTS[0];
    const many = champions.length !== 1;

    const overlay = document.createElement('div');
    overlay.className = 'cg-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', many ? t.titleMany : t.titleOne);
    if (cfg.top) overlay.dataset.anchor = 'top';
    if (!cfg.backdrop) overlay.style.background = 'transparent';

    const modal = document.createElement('div');
    modal.className = 'cg';
    modal.dataset.variant = variant.id;
    modal.dataset.lang = lang;
    modal.dataset.font = FONT_SIZES.some((f) => f.id === cfg.fontSize) ? cfg.fontSize : 'l';
    modal.dataset.confettiLayer = cfg.confetti.layer;
    modal.dataset.count = String(Math.min(champions.length, MAX_CHAMPIONS));
    champions = champions.slice(0, MAX_CHAMPIONS);

    const artHtml = art ? `<div class="cg-art"><div class="cg-art-img"></div><div class="cg-art-hue"></div><div class="cg-art-scrim"></div></div>` : '';
    const flags = cfg.flags ? `<div class="cg-lang">${Object.entries(LANG_FLAGS).map(([code, f]) =>
        `<button type="button" data-lang="${code}" title="${f.label}" class="${code === lang ? 'is-active' : ''}" data-track="Congrats: language ${code}"><img src="${f.icon}" alt="${f.label}" width="20" height="20"></button>`).join('')}</div>` : '';
    const x = `<button type="button" class="cg-x" aria-label="${escapeHtml(t.close)}" data-track="Congrats: x">&times;</button>`;
    const body = `
        <div class="cg-body">
            <span class="cg-eyebrow">${escapeHtml(t.eyebrow)}</span>
            <h2 class="cg-title">${escapeHtml(many ? t.titleMany : t.titleOne)}</h2>
            ${t.lead ? `<p class="cg-lead">${escapeHtml(t.lead)}</p>` : ''}
            <ul class="cg-list">${champions.map((c) => itemHtml(c, t, lang, cfg)).join('')}</ul>
        </div>
        <div class="cg-foot"><button type="button" class="cg-close" data-track="Congrats: close">${escapeHtml(t.close)}</button></div>`;
    const confettiCard = cfg.confetti.on && cfg.confetti.scope === 'card' ? '<canvas class="cg-confetti" aria-hidden="true"></canvas>' : '';

    if (variant.id === 'spotlight') {
        modal.innerHTML = `${artHtml}${confettiCard}${flags}${x}<div class="cg-scroll">${body}</div>`;
    } else if (variant.id === 'marquee') {
        modal.innerHTML = `${confettiCard}${flags}${x}<div class="cg-scroll">
            <div class="cg-marquee"><span class="cg-marquee-cup">🏆</span><span class="cg-marquee-word">${escapeHtml(many ? t.titleMany : t.titleOne)}</span></div>${body}</div>`;
    } else {
        modal.innerHTML = `${confettiCard}${flags}${x}<div class="cg-scroll">${artHtml}${body}</div>`;
    }
    if (variant.id === 'marquee') modal.querySelector('.cg-title')?.remove();

    if (art) {
        const pos = ART_POSITIONS.find((p) => p.id === cfg.artPos) || ART_POSITIONS[0];
        modal.style.setProperty('--art-fallback', art.css || 'var(--header-bg)');
        modal.style.setProperty('--art-image', art.url ? `url("${art.url}")` : 'none');
        modal.style.setProperty('--art-blend', treat.blend);
        modal.style.setProperty('--art-filter', treat.filter);
        modal.style.setProperty('--art-pos', pos.css);
        modal.style.setProperty('--art-mix', art.url && treat.id !== 'none' ? (cfg.mix ?? 35) / 100 : 0);
    }

    modal.querySelectorAll('.cg-lang button').forEach((b) => b.addEventListener('click', () => {
        setPopupLang(b.dataset.lang); onLang?.(b.dataset.lang);
    }));
    modal.querySelector('.cg-x').addEventListener('click', () => onExit?.('x'));
    modal.querySelector('.cg-close').addEventListener('click', () => onExit?.('close'));
        /* Clicking away. NOT a data-track on the overlay — js/analytics.js matches
       closest('[data-track]'), so that would also catch every click bubbling out
       of the card. An explicit target check + shabi:interaction instead, exactly
       as the promo does. */
    overlay.addEventListener('click', (e) => {
        if (e.target !== overlay) return;
        window.dispatchEvent(new CustomEvent('shabi:interaction', { detail: { target: 'Congrats: backdrop' } }));
        onExit?.('backdrop');
    });

    if (cfg.confetti.on && cfg.confetti.scope === 'screen') {
        const c = document.createElement('canvas');
        c.className = 'cg-screen-confetti';
        c.setAttribute('aria-hidden', 'true');
        overlay.appendChild(c);
    }
    overlay.appendChild(modal);
    return overlay;
}

/** Start the confetti of a built overlay — call AFTER it is in the DOM (the
 *  canvas needs a size). Returns stop(). */
export function runCongratsConfetti(overlay, cfg) {
    cfg = mergeConfig(cfg);
    const c = overlay.querySelector('.cg-confetti, .cg-screen-confetti');
    return c ? startConfetti(c, cfg.confetti) : () => {};
}

/* ── Analytics ───────────────────────────────────────────────────────────
 * Same model as the UBC promo, with the same FIVE things a visitor can click,
 * one for one:
 *      promo                       congrats
 *      UBC promo: got it      ↔    Congrats: close        (the primary button)
 *      UBC promo: closed      ↔    Congrats: x            (the ×, and Escape)
 *      UBC promo: backdrop    ↔    Congrats: backdrop     (clicked away)
 *      UBC promo: language xx ↔    Congrats: language xx  (the two flags)
 * The notice APPEARING is not a click: it is the `congrats_banner` column, the
 * 🏆 page-mark in the dashboard. One difference from the promo, forced by the
 * data: whether it shows depends on league results, which arrive long after the
 * pageview beacon, so it can never be stamped on the pageview itself. It is
 * stamped on every event AFTER it appears (its exit click always among them),
 * via the 'shabi:congrats-shown' event js/analytics.js listens for, and the
 * dashboard marks a VISIT if any of its events carries it.
 */
export const CONGRATS_TRACK = {
    close: 'Congrats: close',
    x: 'Congrats: x',
    backdrop: 'Congrats: backdrop',
    lang: (code) => `Congrats: language ${code}`,
};

/* ── Site entry point ────────────────────────────────────────────────────── */

let _mounted = false;

/** Resolves once no UBC promo overlay is on screen — the two notices never
 *  stack; the congratulations waits for the announcement to be closed. */
function promoClear() {
    if (!document.querySelector('.promo-overlay')) return Promise.resolve();
    return new Promise((res) => {
        const mo = new MutationObserver(() => {
            if (!document.querySelector('.promo-overlay')) { mo.disconnect(); res(); }
        });
        mo.observe(document.body, { childList: true });
    });
}

/**
 * Show the congratulations if this device has not yet seen THIS set of
 * champions. Called un-awaited from js/analytics.js on app pages only.
 * Never inside a frame: the Congrats Lab shows the real site behind its
 * device frames, and that site must not open a notice of its own.
 */
export async function mountCongratsNotice() {
    if (_mounted || window.self !== window.top) return false;
    const [{ loadAllLeagues }, { loadPlayersMetadata }] = await Promise.all([
        import('../compute/crossLeague.js'), import('../data/store.js'),
    ]);
    const cfg = await loadCongratsConfig();
    let leagues, meta;
    try { [leagues, meta] = await Promise.all([loadAllLeagues(), loadPlayersMetadata()]); }
    catch { return false; }
    const champions = findRecentChampions(leagues, meta || {}, { lookbackMonths: cfg.lookbackMonths });
    if (!champions.length || wasSeen(champions)) return false;

    await promoClear();
    if (_mounted || wasSeen(champions)) return false;
    _mounted = true;

    injectCongratsStyles();
    let overlay;
    const close = () => {
        overlay.remove();
        document.removeEventListener('keydown', onKey, true);
    };
    // Escape = the ×, as in the promo. Capture phase, so it wins over
    // navigation.js's global Escape → history.back().
    const onKey = (e) => {
        if (e.key !== 'Escape' || !overlay.isConnected) return;
        e.preventDefault(); e.stopImmediatePropagation();
        window.dispatchEvent(new CustomEvent('shabi:interaction', { detail: { target: CONGRATS_TRACK.x } }));
        close();
    };
    const build = (lang) => buildCongratsModal(cfg, {
        champions, lang, onExit: close,
        onLang: (l) => { const next = build(l); overlay.replaceWith(next); overlay = next; runCongratsConfetti(next, cfg); },
    });
    overlay = build(getPopupLang());
    document.body.appendChild(overlay);
    markSeen(champions);            // seen once SHOWN — closing is not required
    runCongratsConfetti(overlay, cfg);
    document.addEventListener('keydown', onKey, true);
    window.dispatchEvent(new CustomEvent('shabi:congrats-shown'));
    return true;
}
