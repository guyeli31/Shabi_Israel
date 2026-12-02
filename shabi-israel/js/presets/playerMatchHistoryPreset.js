/**
 * playerMatchHistoryPreset.js — E preset for the player.html match history table.
 * Matches lab's buildE shape; per-page enrichments injected via callbacks.
 */

import { getFlagCode, formatNumber } from '../utils/helpers.js';
import { displayPlayerName } from '../utils/nameDisplay.js';
import { formatMatchStamp } from '../utils/matchTime.js';
import { netLuck } from '../compute/netLuck.js';
import { prPointClass } from '../compute/leagueTypes.js';
import { cancelledMarkHtml, CANCELLED_ROW_CLASS } from '../render/retirementMarks.js';

function pct(n, total) { return ((n / total) * 100).toFixed(1) + '% wins'; }

/**
 * @param {object} input
 *   playerMatches — getPlayerMatches() output
 *   leagueConfig  — getLeagueConfig(params)
 *   params        — league_params.json
 *   flagUrl       — (countryCode) => string
 *   enrich        — { opponentLink(name) => {open,close}, opponentSuffix(name) => html, isHidden(name) => boolean }
 */
export function buildPlayerMatchHistoryPreset({ playerMatches, leagueConfig, params, flagUrl, enrich = {} }) {
    const customFlags = params.CustomFlags || {};

    function oppCell(name, opts = {}) {
        if (enrich.isHidden && enrich.isHidden(name)) return `<i class="player-hidden">N/A</i>`;
        const code = getFlagCode(name, customFlags);
        const img  = `<img class="flag" src="${flagUrl(code)}" alt="${code}">`;
        const link = enrich.opponentLink ? enrich.opponentLink(name) : { open: '', close: '' };
        const suffix = enrich.opponentSuffix ? enrich.opponentSuffix(name) : '';
        const shown = displayPlayerName(name);
        const text = opts.italic ? `<i style="color:var(--color-text-muted)">${shown}</i>` : shown;
        return `${img}${link.open}${text}${link.close}${suffix}`;
    }

    // The lower PR of the pair is bold. Where it also earns a point (UBC) the
    // pair is coloured as a result instead — leagueTypes.js → `prPointClass`.
    const prCell = (v, other) => {
        if (typeof v !== 'number') return '—';
        const text = v.toFixed(2);
        const cls = prPointClass(leagueConfig.showPRWins === true, v, other);
        if (cls) return `<span class="${cls}">${text}</span>`;
        return (typeof other === 'number' && v < other) ? `<b>${text}</b>` : text;
    };

    const cols = [
        { key: 'opponent', label: 'Opponent', type: 'string', sortable: true, colorFn: null,
          tdClass: 'player-cell',
          format: (v, row) => oppCell(v, row._unplayed ? { italic: true } : {}) },
        ...(leagueConfig.playerResultMode === 'points' ? [
            { key: 'matchPoints', label: 'Pts', type: 'number', sortable: true, colorFn: null,
              sortKey: row => typeof row.matchPoints === 'number' ? row.matchPoints : null,
              format: v => {
                  if (typeof v !== 'number') return '';
                  if (v === 2) return `<b style="color:var(--color-win)">${v}</b>`;
                  if (v === 0) return `<b style="color:var(--color-loss)">${v}</b>`;
                  return String(v);
              } },
        ] : [
            { key: 'result', label: 'Result', type: 'string', sortable: true, colorFn: null,
              sortKey: row => row.result === 'WIN' ? 2 : row.result === 'LOSS' ? 0 : row.result === 'DRAW' ? 1 : -1,
              format: (v, row) => {
                  const t = row._technical ? ' <small>(T)</small>' : '';
                  if (v === 'WIN')  return `<b style="color:var(--color-win)">WIN</b>${t}`;
                  if (v === 'LOSS') return `<b style="color:var(--color-loss)">LOSS</b>${t}`;
                  if (v === 'DRAW') return `<b>DRAW</b>`;
                  return v;
              } },
        ]),
        { key: 'score', label: 'Score', type: 'string', sortable: false, colorFn: null,
          format: (v, row) => row.result === 'WIN' && v !== '—' ? `<b>${v}</b>` : v },
        ...(leagueConfig.showPR ? [
            { key: 'pr', label: 'PR', type: 'number', sortable: true, colorFn: null,
              sortKey: row => typeof row.pr === 'number' ? row.pr : null,
              format: (v, row) => prCell(v, row.oppPR) },
            { key: 'oppPR', label: 'Opp PR', type: 'number', sortable: true, colorFn: null,
              sortKey: row => typeof row.oppPR === 'number' ? row.oppPR : null,
              format: (v, row) => prCell(v, row.pr) },
        ] : []),
        ...(leagueConfig.showLuck !== false ? [
            { key: 'luck', label: 'Luck', type: 'number', sortable: true, colorFn: null,
              sortKey: row => typeof row.luck === 'number' ? row.luck : null,
              format: v => {
                  if (typeof v !== 'number') return '—';
                  return v > 0 ? `<b>${v.toFixed(2)}</b>` : v.toFixed(2);
              } },
        ] : []),
        { key: 'date',  label: 'Date',  type: 'string', sortable: true, colorFn: null,
          sortKey: row => row._timestamp ?? 0 },
    ];

    const data = playerMatches.map(m => {
        if (!m.played) {
            // "Not played" and "cancelled" are different answers: the first is
            // a fixture still to come, the second one that never will be. Both
            // count towards nothing (`_unplayed` keeps them out of the summary
            // row), but the reader is told which is which.
            // See docs/RETIREMENT-POLICY.md §3.
            const cancelled = !!m._cancelled;
            return {
                opponent: m.opponent, date: '', score: '',
                pr: null, oppPR: null, luck: null,
                result: cancelled ? cancelledMarkHtml() : 'Not played',
                matchPoints: null,
                _unplayed: true, _cancelled: cancelled, _timestamp: 0,
            };
        }
        const isTechnical = m._technical || false;
        const isDraw      = m._draw || false;
        const won         = m.scoreSelf > m.scoreOpp;
        const result      = isDraw ? 'DRAW' : won ? 'WIN' : 'LOSS';
        const matchWin    = won ? 1 : 0;
        const prWin       = (!isTechnical && typeof m.prSelf === 'number' && typeof m.prOpp === 'number' && m.prSelf < m.prOpp) ? 1 : 0;
        return {
            opponent:    m.opponent,
            date:        formatMatchStamp(m.updatedAt),
            _timestamp:  m.updatedAt ? new Date(m.updatedAt).getTime() : 0,
            score:       isTechnical ? '—' : `${m.scoreSelf}-${m.scoreOpp}`,
            pr:          isTechnical ? null : m.prSelf,
            oppPR:       isTechnical ? null : m.prOpp,
            luck:        isTechnical ? null : netLuck(m),
            result,
            matchPoints: matchWin + prWin,
            _technical:  isTechnical,
        };
    });

    const buildSummaryRow = (data) => {
        const played = data.filter(r => !r._unplayed);
        const n = played.length;
        if (!n) return { opponent: 'AVERAGES', result: '0 matches', matchPoints: '0 matches' };
        const nonTech = played.filter(r => r.pr !== null);
        const nt = nonTech.length;
        const avgPR    = nt ? formatNumber(nonTech.reduce((s, r) => s + r.pr,    0) / nt) : null;
        const avgOppPR = nt ? formatNumber(nonTech.reduce((s, r) => s + r.oppPR, 0) / nt) : null;
        const avgLuck  = nt ? formatNumber(nonTech.reduce((s, r) => s + r.luck,  0) / nt) : null;
        const wins     = played.filter(r => r.result === 'WIN').length;
        const totalPts = played.reduce((s, r) => s + (r.matchPoints ?? 0), 0);
        const avgPts   = (totalPts / n).toFixed(2);
        // The average is written x̄-style (bar over "pts"), as in table D's header.
        const statLine = leagueConfig.playerResultMode === 'points'
            ? `${n} matches<br>${avgPts} <span class="th-mean" title="Average points per match">pts</span>`
            : `${n} matches<br>${pct(wins, n)}`;
        return {
            opponent: 'AVERAGES',
            date: '', score: '',
            ...(leagueConfig.showPR ? { pr: avgPR, oppPR: avgOppPR } : {}),
            luck: avgLuck,
            result:      statLine,
            matchPoints: statLine,
            // The line spans Pts/Result AND Score (empty in this row), so it no
            // longer sets the width of a column of single digits.
            _spans: { matchPoints: 2, result: 2 },
        };
    };

    const getRowClass = (row) =>
        row._cancelled ? `unplayed ${CANCELLED_ROW_CLASS}` : (row._unplayed ? 'unplayed' : null);

    return {
        tableId:    'E',
        data,
        cols,
        fontClass:  'font-small',
        stickyCols: 1,
        medalRows:  false,
        showTopN:   null,
        mfMb:       'var(--space-md)',
        getRowClass,
        buildSummaryRow,
    };
}
