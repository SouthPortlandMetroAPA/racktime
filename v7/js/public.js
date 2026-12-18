// The schedule page. Reads only.
//
// TWO WAYS TO BE HERE. While RackTime is open to everyone, everything is shown and nobody is asked to sign in. Once it is
// private the service answers "sign in first", and this page shows a sign-in (js/host.js) and then only the locations that
// sign-in is for. The service decides what is in an answer; this page only draws it. `?signin=1` shows the sign-in early.
//
// Everything the viewer picked is in the address (?host= venue, &d= division number, &session=, &view=all),
// so Back works, a link can be shared, and a refresh of the data never loses their place.
// Old RackTime's &div= was a database row id; it is ignored, so an old link to one division shows its venue.
// Data: the gatekeeper's public routes. A counter ("stamp") moves on every save; the page asks for it
// every 45 seconds while it is on screen and reloads the session only when it moved.
import { el, fill, empty } from './dom.js';
import { get } from './gate.js';
import { arrive, askScreen, stillAsking, pass, previewing, forget, signOut } from './host.js';
import { openingSession, sessionKey, playsAt, weeksOf, todayIso, alike } from './pick.js';
import { fmtUpdated, rktFmtDay, divDayTimeCmp, pairRoot, pairFormatLabel, groupDivisionsByPair, toTitle } from './copied.js';

const LOOK_EVERY_MS = 45 * 1000;
const $ = id => document.getElementById(id);

let sessions = null;          // [{ name, first, last, divisions }]
let loaded = null;            // the session on screen, as the gatekeeper gave it
let stamp = null;
let looking = false;
let failed = false;           // the last attempt to load did not get through
let places = null;            // signed in: the locations this sign-in is for, [{ slug, name }]. Otherwise null
let waiting = null;           // a sign-in screen is showing: 'ask' (the address) or 'link' (the Sign in button). Otherwise null
let asBar = false;            // the last load went through a bar's sign-in

const params = () => new URLSearchParams(location.search);
function link(changes) {
  const p = params();
  for (const [k, v] of Object.entries(changes)) { if (v === null) p.delete(k); else p.set(k, v); }
  const s = p.toString();
  return s ? '?' + s : './';
}
// A link that changes the view without loading the page again.
function go(changes, props, ...kids) {
  const href = link(changes);
  return el('a', { ...props, href, onclick: e => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    e.preventDefault();
    const before = params().get('session');
    history.pushState(null, '', href === './' ? location.pathname : href);
    if (params().get('session') !== before) load(); else { draw(); window.scrollTo(0, 0); $('view').focus({ preventScroll: true }); }
  } }, kids);
}

// The session to show. null when the address names one that isn't there (or when there are none).
function wanted() {
  const key = params().get('session');
  return key ? sessions.find(s => sessionKey(s.name) === key) || null : openingSession(sessions, todayIso());
}
// Is the session in hand the one asked for? Everything drawn goes through this: a viewer on weak wifi must
// never see one session's dates under another session's name.
const inHand = () => !!(loaded && sessions && wanted() && loaded.session === wanted().name);

// Loads the sessions and the one on screen. When the viewer picks again before an answer arrives, the
// late answer is dropped.
let turn = 0;
async function load() {
  const mine = ++turn;
  if (sessions && !inHand()) { failed = false; draw(); }          // take the other session off the screen at once
  const mineToo = pass();
  let signedIn = !!mineToo;
  if (!signedIn && params().has('signin')) return signIn();
  let list = await get(signedIn ? '/v1/host/home' : '/v1/public/sessions', { pass: mineToo });
  // A gatekeeper from before sign-ins has been put back: RackTime is open to everyone then, so show it that way.
  if (signedIn && list.status === 404) { signedIn = false; list = await get('/v1/public/sessions'); }
  if (mine !== turn) return;
  if (list.status === 401) {                                      // private and not signed in, or signed out from outside
    if (!signedIn) return signIn('', true);
    const was = previewing(); forget(); places = null; sessions = null; loaded = null; stamp = null;
    if (was) return signIn('That preview is over.');
    note = 'You’re signed out on this device.';
    return load();
  }
  if (list.status !== 200) return trouble();
  waiting = null; asBar = signedIn; note = '';
  places = signedIn ? list.data.places : null;
  sessions = signedIn ? list.data.sessions : list.data;
  drawWho();
  if (!wanted()) { loaded = null; stamp = signedIn ? list.data.stamp : null; failed = false; return draw(); }
  if (!inHand()) { failed = false; draw(); }                     // say "loading" while the right one is fetched
  const answer = await get((signedIn ? '/v1/host' : '/v1/public') + '/session?name=' + encodeURIComponent(wanted().name), { pass: mineToo });
  if (mine !== turn) return;
  if (answer.status !== 200) return trouble();
  loaded = answer.data; stamp = answer.data.stamp; failed = false;
  draw();
}

let note = '';
function signIn(words, closed) {
  if (waiting === 'ask' && stillAsking(closed)) { note = ''; return; }
  waiting = 'ask'; asBar = false; places = null; sessions = null; loaded = null; stamp = null;
  drawWho(); drawSessions();
  $('subline').textContent = 'Host-location schedule viewer'; document.title = 'RackTime';
  askScreen(words || note, closed); note = '';
}

// The gatekeeper could not be reached. What is already on screen stays, if it is what the viewer asked
// for; otherwise say so plainly.
function trouble() {
  failed = true;
  if (!inHand() && !waiting) draw();                              // a sign-in screen says for itself when it can't get through
}

async function look() {
  if (document.hidden || looking || waiting === 'link') return;
  looking = true;
  try {
    // At the sign-in: has RackTime been opened to everyone again, or has this browser signed in in another tab?
    if (waiting) { if (!params().has('signin') && (pass() || (await get('/v1/public/stamp')).status === 200)) await load(); return; }
    const now = await get(asBar ? '/v1/host/stamp' : '/v1/public/stamp', { pass: asBar ? pass() : null });
    if (now.status === 401 || (asBar && now.status === 404)) await load();
    else if (now.status !== 200) trouble();
    else if (!inHand() || now.data.stamp !== stamp) await load();
  } finally { looking = false; }
}

// ---- drawing ------------------------------------------------------------------------------------

// Whatever goes wrong while drawing, the viewer gets words and not a frozen page.
function draw() {
  try { drawAll(); } catch (e) {
    fill($('view'), empty('🛠️', 'This page hit a problem', 'Reload it. If it keeps happening, tell the league office.'));
    console.error('draw: ' + (e && e.name));
  }
}
function drawAll() {
  drawSessions();
  const view = $('view'), slug = params().get('host') || (places && places.length === 1 ? places[0].slug : null), number = params().get('d');
  $('subline').textContent = 'Host-location schedule viewer';
  document.title = 'RackTime';
  if (!inHand()) {
    if (failed) return fill(view, empty('📡', 'Can’t load the schedules right now', 'This page will keep trying. Check your connection if it goes on.'));
    if (sessions && !sessions.length) return fill(view, empty('📅', places ? 'Nothing at your location yet' : 'No schedules yet', 'Check back once this session’s schedules are posted.'));
    if (sessions && !wanted()) return fill(view, empty('🤷', 'That session isn’t here', 'The link may be old or mistyped.',
      el('p', { class: 'empty-more' }, go({ session: null, d: null, view: null }, { class: 'btn' }, 'See the current session'))));
    return fill(view, empty('⏳', 'Loading schedules…'));
  }
  if (!slug) return drawVenues(view);
  const venue = loaded.venues.find(v => v.slug === slug);
  if (places && !venue) {
    const own = places.find(p => p.slug === slug), like = own ? [] : alike(slug, places);
    if (like.length === 1) {                                            // an old name of one of theirs, on a printed code perhaps
      const p = params(); p.set('host', like[0].slug); history.replaceState(null, '', '?' + p);
      return drawAll();
    }
    return fill(view, back(), own ? empty('📄', own.name, 'Nothing here this session.') : empty('🔒', 'This isn’t one of your locations', 'Or the link is old. This sign-in is for:',
      places.map(p => el('p', { class: 'empty-more' }, go({ host: p.slug, d: null, view: null }, { class: 'btn outline' }, p.name)))));
  }
  if (!venue) {
    const like = alike(slug, loaded.venues);
    return fill(view, back(), empty('🤷', 'Host not found', 'It has no schedule this session, or the link is old.',
      like.length ? el('p', { class: 'empty-more' }, 'Looking for one of these?') : null,
      like.map(v => el('p', { class: 'empty-more' }, go({ host: v.slug, d: null, view: null }, { class: 'btn outline' }, v.name))),
      el('p', { class: 'empty-more' }, go({ host: null, d: null, view: null }, { class: 'btn' }, 'See all hosts'))));
  }
  $('subline').textContent = venue.name;
  document.title = venue.name + ' · RackTime';
  const here = loaded.divisions.filter(d => playsAt(d, slug));
  const division = number && here.find(d => d.number === number);
  if (division) return drawDivision(view, venue, here, division);
  drawVenue(view, venue, here);
}

// With one location there is no list to go back to.
const back = () => places && places.length < 2 ? null : go({ host: null, d: null, view: null }, { class: 'crumb' }, places ? '← Your locations' : '← All hosts');

// Who is signed in, and the way out. Nothing at all while RackTime is open to everyone.
function drawWho() {
  const bar = $('who');
  bar.hidden = !places;
  if (!places) return fill(bar);
  fill(bar, el('span', { class: 'grow' }, previewing() ? 'Preview: this is what this location sees' : 'Signed in'),
    el('button', { class: 'btn outline small', type: 'button', id: 'signOut', onclick: async () => {
      turn++; note = previewing() ? 'That preview is over.' : 'Signed out on this device.';
      const words = note;
      signOut(); signIn(words); note = words; await load();             // off the screen first; then whatever everyone may see
    } }, previewing() ? 'End preview' : 'Sign out'));
}
const plural = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');

function drawSessions() {
  const bar = $('sessionBar');
  if (!sessions || sessions.length < 2) { bar.hidden = true; return fill(bar); }
  if (bar.contains(document.activeElement)) return;              // the viewer is choosing: leave it alone
  const on = wanted()?.name;
  bar.hidden = false;
  fill(bar, el('label', { for: 'sessionSel' }, 'Session:'),
    el('select', { id: 'sessionSel', onchange: e => {
      const p = params(); p.set('session', e.target.value); p.delete('d');
      history.pushState(null, '', '?' + p); e.target.blur(); load();
    } }, on ? null : el('option', { value: '', selected: true }, 'Choose…'), sessions.slice().sort((a, b) => b.first.localeCompare(a.first))
      .map(s => el('option', { value: sessionKey(s.name), selected: s.name === on }, s.name))));
}

function drawVenues(view) {
  const venues = (places || loaded.venues).map(v => ({ ...v, n: loaded.divisions.filter(d => playsAt(d, v.slug)).length })).filter(v => v.n || places);
  if (!venues.length) return fill(view, empty('📅', 'No schedules for this session yet', 'Check back once this session’s schedules are posted.'));
  venues.sort((a, b) => a.name.localeCompare(b.name));
  fill(view, el('div', { class: 'hosts' }, venues.map(v =>
    go({ host: v.slug }, { class: 'host-card' },
      el('div', { class: 'host-name' }, v.name),
      el('div', { class: 'host-meta' }, v.n ? plural(v.n, 'division') : 'Nothing this session')))));
}

// 8-Ball and 9-Ball divisions of the same teams share a card. The copied helpers want old field names.
function groups(divisions) {
  const old = divisions.map(d => ({ id: d.number, name: d.name, day_of_play: d.day, start_time: d.time, d }));
  // Same name root is not enough: "Willamette 8 Ball" on Tuesday and "Willamette 9 Ball" on Thursday are two
  // cards, or Thursday's players would be told Tuesday.
  const nights = new Map();                                       // not Map.groupBy: older phones do not have it
  for (const x of old) { const k = x.day_of_play + '|' + x.start_time; if (!nights.has(k)) nights.set(k, []); nights.get(k).push(x); }
  return [...nights.values()].flatMap(night => [...groupDivisionsByPair(night).values()]).sort((a, b) => divDayTimeCmp(a[0], b[0])).map(g => g.map(x => x.d));
}
const groupTitle = g => g.length > 1 ? (toTitle(pairRoot(g[0].name)) || g[0].name) : g[0].name;

function drawVenue(view, venue, here) {
  fill(view, back(),
    el('div', { class: 'host-header' }, el('h2', null, venue.name),
      el('div', { class: 'sub' }, plural(here.length, 'division') + (here.length === 1 ? ' plays here' : ' play here'))),
    here.length ? el('div', { class: 'divs' }, groups(here).map(g => {
      const d = g[0], when = [d.day, d.time].filter(Boolean).join(' · ');
      return go({ host: venue.slug, d: d.number }, { class: 'div-card' },
        el('div', { class: 'div-text' },
          el('div', { class: 'div-when' }, when || el('span', { class: 'tba' }, 'Day & time TBA')),
          el('div', { class: 'div-name' }, el('span', { class: 'num' }, '#' + g.map(x => x.number).join(' / ')), groupTitle(g)),
          el('div', { class: 'div-updated' }, 'Updated ' + fmtUpdated(Math.max(...g.map(x => x.updated))))),
        el('div', { class: 'div-go' }, '›'));
    })) : empty('📄', 'Nothing here this session', 'Pick another host or another session.'));
}

function drawDivision(view, venue, here, division) {
  const group = groups(here).find(g => g.includes(division));
  const all = !places && params().get('view') === 'all';              // the full division names other locations
  const title = group.length > 1
    ? group.map(d => d.number).join('/') + ' — ' + groupTitle(group)
    : division.number + ' — ' + division.name;
  document.title = title + ' · ' + venue.name + ' · RackTime';
  const toggle = (label, on, value) => go({ view: value }, { class: 'wk-tbtn' + (on ? ' active' : ''), 'aria-current': on ? 'true' : null }, label);
  fill(view,
    go({ d: null, view: null }, { class: 'crumb' }, '← ' + venue.name),
    el('div', { class: 'host-header' }, el('h2', null, title),
      el('div', { class: 'sub' }, [division.day, division.time].filter(Boolean).join(' · ') + ' · Updated ' + fmtUpdated(division.updated))),
    group.length > 1 ? el('div', { class: 'pair-tabs' }, group.map(d =>
      go({ d: d.number }, { class: 'pair-tab' + (d === division ? ' active' : ''), 'aria-current': d === division ? 'true' : null }, pairFormatLabel(d.name)))) : null,
    places ? null : el('div', { class: 'wk-toggle' }, toggle('At ' + venue.name, !all, null), toggle('Full division', all, 'all')),
    weeksOf(division, venue.slug, !all).map(w => drawWeek(w, all)));
}

function drawWeek(w, all) {
  const head = label => el('div', { class: 'wk-hdr' }, el('span', { class: 'wk-num' }, label), el('span', { class: 'wk-date' }, rktFmtDay(w.date)));
  if (w.kind === 'noplay') return el('div', { class: 'wk-week wk-off' }, head(w.label === 'No Play' ? 'No play' : w.label));
  if (w.kind === 'playoff') return el('div', { class: 'wk-week wk-playoff' }, head('Week ' + w.week), el('div', { class: 'wk-match wk-none' }, 'Playoffs'));
  const names = new Map(loaded.venues.map(v => [v.slug, v.name]));
  return el('div', { class: 'wk-week' }, head('Week ' + w.week),
    w.matches.map(m => el('div', { class: 'wk-match' + (all && m.here ? ' wk-athere' : '') },
      el('span', { class: 'wk-home' }, m.home.name), el('span', { class: 'wk-vs' }, 'vs'), el('span', { class: 'wk-away' }, m.away.name),
      m.here ? el('span', { class: 'wk-here' }, '📍 here') : m.venue ? el('span', { class: 'wk-loc' }, names.get(m.venue)) : null)),
    w.matches.length ? null : el('div', { class: 'wk-match wk-none' }, '— no matches scheduled —'),
    w.byes.map(t => el('div', { class: 'wk-match wk-bye' }, t.name + ' — No play')));
}

export async function start() {
  $('home').addEventListener('click', e => { e.preventDefault(); waiting = null; const p = params().get('session'); history.pushState(null, '', p ? '?session=' + p : location.pathname); if (inHand()) draw(); else load(); });
  window.addEventListener('popstate', () => { if (waiting) return; if (inHand()) draw(); else load(); });
  document.addEventListener('visibilitychange', look);
  window.addEventListener('hashchange', open);
  setInterval(look, LOOK_EVERY_MS);
  await open();
}

async function open() {
  if (await arrive(() => { waiting = null; return load(); }, signIn)) { turn++; waiting = 'link'; return; }
  await load();
}
