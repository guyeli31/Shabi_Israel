// telegram-bot — the one place that talks to Telegram.
//
// Two callers, told apart by their secret header:
//   • the DB (sql/telegram_bot.sql trigger): {kind:'notify', history_id} with
//     x-notify-secret → announce a newly played match to every chat following
//     its league;
//   • Telegram (the webhook, x-telegram-bot-api-secret-token) → /start,
//     /leagues, and the inline buttons.
//
// Stateless: a "more details" button carries the match_history id and the
// step, and each press re-builds the message from the row. Nothing about a
// sent message is stored.
//
// SPEED: the database is in Singapore, this function runs next to Telegram, so
// every query is a long round trip. Hence (1) each action is ONE rpc — the
// tg_* functions in sql/telegram_bot.sql — never a chain of selects, and (2) a
// button tap is acknowledged to Telegram at once, in parallel with the work:
// until answerCallbackQuery arrives the user watches the button spin.
//
// Secrets (supabase secrets set --env-file …, made by scripts/telegram-setup.mjs):
//   TG_BOT_TOKEN, TG_WEBHOOK_SECRET, TG_START_CODE
//   TG_API_BASE — optional, tests only (a mock of api.telegram.org)
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are injected by the runtime.

const TOKEN = Deno.env.get('TG_BOT_TOKEN') ?? '';
const SECRET = Deno.env.get('TG_WEBHOOK_SECRET') ?? '';
const START_CODE = Deno.env.get('TG_START_CODE') ?? '';
const API = `${Deno.env.get('TG_API_BASE') ?? 'https://api.telegram.org'}/bot${TOKEN}`;
const DB = `${Deno.env.get('SUPABASE_URL')}/rest/v1`;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const STEPS = 6;

type Card = {
  id: number; league_id: string; league_type?: string; player_a: string; player_b: string;
  score_a: number | null; score_b: number | null;
  pr_a: number | null; pr_b: number | null;
  luck_a: number | null; luck_b: number | null;
  match_length: number | null; played_at: string | null;
  flag_a: string; flag_b: string; seq: number; total: number;
};
type Menu = { allowed: boolean; leagues: { id: string; type?: string; on: boolean }[]; state?: string };

// ── plumbing ────────────────────────────────────────────────────────────────

async function rpc(name: string, args: Record<string, unknown>) {
  const r = await fetch(`${DB}/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`rpc ${name}: ${r.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

async function tg(method: string, body: Record<string, unknown>) {
  const r = await fetch(`${API}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const out = await r.json().catch(() => ({}));
  // "message is not modified" = a double tap; harmless.
  if (!out.ok && !/not modified/.test(out.description ?? '')) {
    console.error(`telegram ${method} failed: ${r.status} ${JSON.stringify(out)}`);
  }
  return out;
}

const esc = (s: unknown) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const b = (s: unknown) => `<b>${esc(s)}</b>`;
// The bot speaks English (the user's choice): names, leagues and numbers are
// all Latin, and Hebrew around them made Telegram for iPhone align lines
// unpredictably (the last line kept landing on the left).
const num = (v: number) => v.toFixed(2);
const signed = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
const has = (...vs: (number | null)[]) => vs.every((v) => v != null && Number.isFinite(Number(v)));

// "IL" → 🇮🇱 (two regional-indicator letters). Codes are the site's flag codes
// (leagues.custom_flags, default IL), all ISO 3166 alpha-2 or UN.
function flag(code: string) {
  const c = (code || 'IL').toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return '';
  return String.fromCodePoint(...[...c].map((ch) => 0x1F1E6 + ch.charCodeAt(0) - 65));
}

// The league-type pill, as text. Labels are the site's LEAGUE_TYPE_LABELS
// (shabi-israel/js/compute/leagueTypes.js); the colours are the user's pick.
const TYPE_TAGS: Record<string, string> = { doubling: '🔵 Doubling', regular: '🟢 Regular', ubc: '🟣 UBC' };
const typeTag = (t?: string | null) => (t ? TYPE_TAGS[t] ?? `⚪ ${String(t).toUpperCase()}` : '');

function normalise(c: Card): Card {
  for (const k of ['score_a', 'score_b', 'pr_a', 'pr_b', 'luck_a', 'luck_b'] as const) {
    (c as any)[k] = c[k] == null ? null : Number(c[k]);
  }
  return c;
}

// ── the match message ───────────────────────────────────────────────────────

function headline(c: Card) {
  const lines = [
    `<b>${flag(c.flag_a)} ${esc(c.player_a)} — ${flag(c.flag_b)} ${esc(c.player_b)}</b>`,
    `League: ${esc(c.league_id)}${c.league_type ? `  ${typeTag(c.league_type)}` : ''}`,
  ];
  if (c.seq) lines.push(`Match: (${c.seq}${c.total ? `/${c.total}` : ''})`);
  if (c.played_at) lines.push(`Date: ${esc(c.played_at)}`);
  return lines;
}

// The details in the order asked for — the winner last, so each tap adds
// a clue and the result itself is the final reveal.
function detail(step: number, r: Card): string {
  const noPr = !has(r.pr_a, r.pr_b);
  const noLuck = !has(r.luck_a, r.luck_b);
  const technical = noPr && noLuck;
  const ml = r.match_length;
  switch (step) {
    case 1:
      return noPr
        ? `📊 PR difference: no PR data${technical ? ' (technical result)' : ''}`
        : `📊 PR difference: ${num(Math.abs(r.pr_a! - r.pr_b!))}`;
    case 2: {
      if (noPr) return '🎯 Played better: no PR data';
      if (r.pr_a === r.pr_b) return `🎯 Played equally well — PR ${num(r.pr_a!)}`;
      const [who, pr] = r.pr_a! < r.pr_b! ? [r.player_a, r.pr_a!] : [r.player_b, r.pr_b!];
      return `🎯 Played better: ${b(who)} — PR ${num(pr)}`;
    }
    case 3:
      return noLuck
        ? '🍀 Luck difference: no luck data'
        : `🍀 Luck difference: ${num(Math.abs(r.luck_a! - r.luck_b!))}`;
    case 4: {
      if (!has(r.score_a, r.score_b)) return "🔢 Loser's points: no data";
      if (technical) return "🔢 Loser's points: technical result, not played on the board";
      const lo = Math.min(r.score_a!, r.score_b!);
      const of = ml ? ` (match to ${ml})` : '';
      if (r.score_a === r.score_b) return `🔢 Draw, ${lo}–${lo}${of}`;
      return `🔢 Loser reached ${lo} point${lo === 1 ? '' : 's'}${of}`;
    }
    case 5: {
      if (noLuck) return '🎰 Luckier: no luck data';
      if (r.luck_a === r.luck_b) return `🎰 Equally lucky — ${signed(r.luck_a!)}`;
      const aMore = r.luck_a! > r.luck_b!;
      const [who, mine, theirs] = aMore
        ? [r.player_a, r.luck_a!, r.luck_b!]
        : [r.player_b, r.luck_b!, r.luck_a!];
      return `🎰 Luckier: ${b(who)} — ${signed(mine)} vs ${signed(theirs)}`;
    }
    case 6: {
      if (!has(r.score_a, r.score_b)) return '🏆 Winner: unknown';
      if (r.score_a === r.score_b) return '🤝 Draw';
      const [who, hi, lo] = r.score_a! > r.score_b!
        ? [r.player_a, r.score_a!, r.score_b!]
        : [r.player_b, r.score_b!, r.score_a!];
      return `🏆 Winner: ${b(who)} (${hi}–${lo}${technical ? ', technical' : ''})`;
    }
  }
  return '';
}

function matchMessage(c: Card, shown: number) {
  const lines = headline(c);
  if (shown > 0) lines.push('');
  for (let s = 1; s <= shown; s++) lines.push(detail(s, c));
  const text = lines.join('\n');
  const markup = shown < STEPS
    ? { inline_keyboard: [[{ text: `🔍 More (${shown + 1}/${STEPS})`, callback_data: `d:${c.id}:${shown + 1}` }]] }
    : { inline_keyboard: [] };
  return { text, parse_mode: 'HTML', reply_markup: markup };
}

async function notify(historyId: number) {
  const p = await rpc('tg_notify_payload', { p_history_id: historyId });
  if (!p?.card || !p.chats?.length) return;
  const msg = matchMessage(normalise(p.card), 0);
  await Promise.all(p.chats.map((chat_id: number) => tg('sendMessage', { chat_id, ...msg })));
}

// A new league opened in a series the chat follows (tg_on_league_running):
// the follow was already carried over by the DB; just say so.
async function carried(p: { league_id: string; from_league: string; chats: number[] }) {
  const text = `🆕 A new league opened: <b>${esc(p.league_id)}</b>\n` +
    `You followed ${esc(p.from_league)}, so you now follow it too.\nChange this any time with /leagues.`;
  await Promise.all((p.chats ?? []).map((chat_id) => tg('sendMessage', { chat_id, text, parse_mode: 'HTML' })));
}

// ── the league menu ─────────────────────────────────────────────────────────

function menuMessage(m: Menu) {
  return {
    text: m.leagues.length
      ? 'Which leagues to follow? Tap a league to turn it on or off.'
      : 'There are no active leagues right now.',
    reply_markup: {
      inline_keyboard: m.leagues.map((l) => [{ text: `${l.on ? '✅' : '⬜️'} ${l.id}${l.type ? ` · ${typeTag(l.type)}` : ''}`, callback_data: `t:${l.id}` }]),
    },
  };
}

// ── Telegram updates ────────────────────────────────────────────────────────

async function onMessage(msg: any) {
  const chatId: number = msg.chat?.id;
  const text: string = (msg.text ?? '').trim();
  if (!chatId || !text) return;
  const [cmd, arg] = text.split(/\s+/, 2);
  const command = cmd.split('@')[0];  // "/leagues@MyBot" in a group

  if (command === '/start') {
    let menu: Menu = await rpc('tg_menu', { p_chat: chatId });
    if (!menu.allowed) {
      if (!START_CODE || arg !== START_CODE) {
        await tg('sendMessage', { chat_id: chatId, text: 'This bot is private.' });
        return;
      }
      const label = [msg.chat.first_name, msg.chat.last_name, msg.chat.username && `@${msg.chat.username}`, msg.chat.title]
        .filter(Boolean).join(' ');
      menu = await rpc('tg_register', { p_chat: chatId, p_label: label });
    }
    await tg('sendMessage', {
      chat_id: chatId,
      text: 'Hi! Every match played in a league you follow will be posted here, and "🔍 More" reveals one more detail per tap.\nChange your leagues any time with /leagues.',
    });
    await tg('sendMessage', { chat_id: chatId, ...menuMessage(menu) });
    return;
  }

  if (command === '/leagues' || /^leagues$/i.test(text)) {
    const menu: Menu = await rpc('tg_menu', { p_chat: chatId });
    if (menu.allowed) await tg('sendMessage', { chat_id: chatId, ...menuMessage(menu) });
  }
}

async function onCallback(q: any) {
  // Stop the button's spinner now — not after the database answers.
  const ack = tg('answerCallbackQuery', { callback_query_id: q.id });
  const chatId: number = q.message?.chat?.id;
  const messageId: number = q.message?.message_id;
  const data: string = q.data ?? '';
  try {
    if (!chatId) return;

    if (data.startsWith('t:')) {
      const menu: Menu = await rpc('tg_toggle', { p_chat: chatId, p_league: data.slice(2) });
      if (!menu.allowed) return;
      await tg('editMessageText', { chat_id: chatId, message_id: messageId, ...menuMessage(menu) });
      return;
    }

    const m = /^d:(\d+):(\d+)$/.exec(data);
    if (!m) return;
    const res = await rpc('tg_open', { p_chat: chatId, p_history_id: Number(m[1]) });
    if (!res.allowed) return;
    if (!res.card) {
      await tg('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
      await tg('sendMessage', { chat_id: chatId, reply_to_message_id: messageId, text: 'This match no longer exists in the system.' });
      return;
    }
    const shown = Math.min(STEPS, Math.max(1, Number(m[2])));
    await tg('editMessageText', { chat_id: chatId, message_id: messageId, ...matchMessage(normalise(res.card), shown) });
  } finally {
    await ack;
  }
}

// ── entry ───────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method !== 'POST' || !SECRET) return new Response('ok');
  const body = await req.json().catch(() => null);
  if (!body) return new Response('bad request', { status: 400 });
  const t0 = Date.now();
  const done = () => new Response('ok', { headers: { 'x-took-ms': String(Date.now() - t0) } });

  const notifySecret = req.headers.get('x-notify-secret');
  if (notifySecret !== null) {
    if (notifySecret !== SECRET) return new Response('forbidden', { status: 403 });
    try {
      if (body.kind === 'carried') await carried(body);
      else await notify(Number(body.history_id));
    } catch (e) {
      console.error(e);
    }
    return done();
  }

  if (req.headers.get('x-telegram-bot-api-secret-token') !== SECRET) {
    return new Response('forbidden', { status: 403 });
  }
  try {
    if (body.message) await onMessage(body.message);
    else if (body.callback_query) await onCallback(body.callback_query);
  } catch (e) {
    console.error(e);
  }
  // Always 200 to Telegram: an error would make it re-deliver the same update.
  return done();
});
