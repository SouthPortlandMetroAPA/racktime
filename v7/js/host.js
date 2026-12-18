// A location signing in to RackTime: the pass it holds, and the two screens for getting one.
//
// One box for the location's email and one button. The answer is the same whatever is typed: the page is never told
// whether an address is on file, so it cannot say. The link in the email is this page with #in=<secret>; the part after #
// is never sent to the web server. Opening it shows a "Sign in" button and uses nothing up until that is pressed, so a mail
// scanner opening the link does no harm. The pass stays in this browser until Sign out, or until it is ended from outside.
//
// #look=<pass> is a preview: good for an hour, for this tab only, beside whatever pass the browser holds.
import { el, fill } from './dom.js';
import { get, post } from './gate.js';

// A browser can be set to keep nothing for a site, and then every touch of its storage throws. The page must work all the
// same: what cannot be kept is held for as long as the page is open.
const PASS = 'racktime.pass', LOOK = 'racktime.look', WANT = 'racktime.want';
const held = new Map(), box = kind => kind === 'tab' ? window.sessionStorage : window.localStorage;
function read(kind, key) { try { return box(kind).getItem(key) ?? held.get(key) ?? null; } catch { return held.get(key) ?? null; } }
function keep(kind, key, value) { held.set(key, value); try { box(kind).setItem(key, value); held.delete(key); } catch { /* held */ } }
function drop(kind, key) { held.delete(key); try { box(kind).removeItem(key); } catch { /* nothing was kept */ } }

const SECRET = /^#(in|look)=([A-Za-z0-9_-]{43})$/;
const view = () => document.getElementById('view');

export const previewing = () => !!read('tab', LOOK);
export const pass = () => read('tab', LOOK) || read('kept', PASS);
// Forgets the pass in use, without ending it.
export function forget() { if (previewing()) drop('tab', LOOK); else drop('kept', PASS); }
// Forgets it and ends it. This device holds it no more, whether or not the service can be reached right now.
export function signOut() { const p = pass(); forget(); if (p) post('/v1/host/out', { pass: p }); }

const bare = search => history.replaceState(null, '', location.pathname + search);

// Deals with what the address brought. Gives true when the Sign in button is showing and the schedule must wait.
// `done()` is called once a pass is in hand, `refused(words)` when the service says the link is spent.
export async function arrive(done, refused) {
  const m = location.hash.match(SECRET);
  if (!m) return false;
  if (m[1] === 'look') { keep('tab', LOOK, m[2]); bare(location.search); return false; }
  // An old link opened again while signed in: unless the service says the pass is dead, it is good, so leave the link alone.
  if (pass() && (await get('/v1/host/stamp', { pass: pass() })).status !== 401) { bare(location.search); return false; }
  linkScreen(m[2], done, refused);
  return true;
}

// Is the address screen up? Then it is not drawn again: somebody may be typing in it. `closed` is true when RackTime is
// private, so whoever came to see a schedule is told why there is none.
export function stillAsking(closed) { const hint = document.getElementById('closed'); if (hint && closed) hint.hidden = false; return !!hint; }
export function askScreen(note, closed) {
  const wanted = new URLSearchParams(location.search).get('host');
  if (wanted) keep('kept', WANT, wanted); else drop('kept', WANT);      // where an old link or QR code was going
  const status = el('p', { class: 'status info', role: 'status', hidden: !note }, note || '');
  const say = (kind, words) => { status.className = 'status ' + kind; status.hidden = false; fill(status, words); };
  const box = el('input', { type: 'email', id: 'email', name: 'email', autocomplete: 'email', inputmode: 'email', onkeydown: e => { if (e.key === 'Enter') ask(); } });
  const button = el('button', { class: 'btn', type: 'button', id: 'ask', onclick: () => ask() }, 'Email me a sign-in link');
  let asking = false;                                                   // not `disabled`: that takes the keyboard's place away
  async function ask() {
    const email = box.value.trim();
    if (asking) return;
    if (!/^\S+@\S+\.\S+$/.test(email)) return say('err', 'That doesn’t look like an email address.');
    asking = true; say('info', 'Asking…');
    const a = await post('/v1/host/ask', { body: { email } });
    asking = false;
    if (a.status === 200) return say('ok', 'If that address is on file, a link is on its way. It works once, for 15 minutes.');
    if (a.status === 400) return say('err', 'That doesn’t look like an email address.');
    say('err', 'Couldn’t reach RackTime. Check the connection and try again.');
  }
  fill(view(), el('section', { class: 'card signin' }, el('h2', null, 'Sign in'),
    el('p', { class: 'hint', id: 'closed', hidden: !closed }, 'RackTime is for host locations.'),
    el('label', { for: 'email', class: 'signin-label' }, 'Your location’s email'), box, button, status,
    el('p', { class: 'hint' }, 'Use the address the league office has for your location.')));
}

function linkScreen(secret, done, refused) {
  const status = el('p', { class: 'status err', role: 'status', hidden: true });
  let trying = false;
  const button = el('button', { class: 'btn', type: 'button', id: 'redeem', onclick: async () => {
    if (trying) return;
    trying = true;
    const a = await post('/v1/host/redeem', { body: { secret } });
    trying = false;
    if (a.status === 200) {
      const old = read('kept', PASS), wanted = read('kept', WANT);
      keep('kept', PASS, a.data.pass); drop('kept', WANT);
      if (old) post('/v1/host/out', { pass: old });                      // one browser, one pass
      bare(wanted ? '?host=' + encodeURIComponent(wanted) : location.search);
      return done();
    }
    // Only the service can say that a link is spent. Anything else is a passing fault: the link and the button stay.
    if (a.status !== 401 && a.status !== 400) { status.hidden = false; return fill(status, 'Couldn’t reach RackTime, so you’re not signed in yet. Try again in a moment.'); }
    bare(location.search);
    refused('That link is used up or too old. Ask for a new one.');
  } }, 'Sign in');
  fill(view(), el('section', { class: 'card signin' }, el('h2', null, 'Sign in on this device'), button,
    el('p', { class: 'hint' }, 'You stay signed in here until you sign out.'), status));
}
