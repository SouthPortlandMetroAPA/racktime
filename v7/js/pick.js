// Decisions the public page makes from data alone. No screen, no requests: easy to test.

// Today's date where the viewer is, as YYYY-MM-DD.
export function todayIso(now = new Date()) {
  const two = n => String(n).padStart(2, '0');
  return now.getFullYear() + '-' + two(now.getMonth() + 1) + '-' + two(now.getDate());
}

// The session the page opens on: the one being played today; between sessions, the next to start; after
// the last one, the most recent. `sessions` is [{ name, first, last }]. Two can overlap by a week at a
// changeover: then the one that started later.
export function openingSession(sessions, today) {
  if (!sessions.length) return null;
  const byStart = sessions.slice().sort((a, b) => a.first.localeCompare(b.first));
  const playing = byStart.filter(s => s.first <= today && today <= s.last);
  if (playing.length) return playing.at(-1);
  const next = byStart.find(s => s.first > today);
  return next || byStart.slice().sort((a, b) => a.last.localeCompare(b.last)).at(-1);
}

// "Summer 2027" <-> "summer-2027", for links.
export const sessionKey = name => name.toLowerCase().replace(/\s+/g, '-');

export const playsAt = (division, slug) => division.teams.some(t => t.venue === slug);

// A division's weeks, in printed order, for the screen. With `slug`, only what is at that venue: every
// week is still listed, with what is played there. The home team is the one printed first, and a match
// is played at the home team's venue. `byes` is only filled for the full division.
//   { kind: 'week', week, date, matches: [{ home, away, venue, here }], byes: [team] }
//   { kind: 'noplay', date, label }    { kind: 'playoff', week, date }
export function weeksOf(division, slug, onlyHere) {
  const team = new Map(division.teams.map(t => [t.slot, t]));
  const out = [];
  let open = null;
  for (const row of division.rows) {
    if (row.kind === 'noplay') { out.push({ kind: 'noplay', date: row.date, label: row.label }); open = null; continue; }
    if (row.kind === 'playoff') { out.push({ kind: 'playoff', week: row.week, date: row.date }); open = null; continue; }
    if (!open || open.week !== row.week || open.date !== row.date) {
      open = { kind: 'week', week: row.week, date: row.date, matches: [], byes: [] };
      out.push(open);
    }
    if (row.kind === 'week') continue;                             // only says that there is such a week
    const home = team.get(row.home);
    // A bye is a team's week off. It is not played anywhere, so it belongs to the division and to no venue.
    if (row.kind === 'bye') { if (!onlyHere) open.byes.push(home); continue; }
    const here = !!slug && home.venue === slug;
    if (onlyHere && !here) continue;
    open.matches.push({ home, away: team.get(row.away), venue: home.venue, here });
  }
  return out;
}

// Venues an old link may mean: every word of the old link name is in the new one. "jo-s-grill" finds
// "jo-s-grill-canby". At most five.
export function alike(slug, venues) {
  const words = slug.split('-').filter(w => w && !/^\d$/.test(w));
  return words.length ? venues.filter(v => { const has = new Set(v.slug.split('-')); return words.every(w => has.has(w)); }).slice(0, 5) : [];
}
