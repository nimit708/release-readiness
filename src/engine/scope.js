// Scope resolution: find the release (Jira Fix Version) the user means.
import { toDay, calendarDaysBetween } from './dates.js';

function normalise(name) {
  return String(name || '').trim().toLowerCase();
}

/**
 * @param {Array} versions  Jira project versions (id, name, releaseDate, released, archived)
 * @param {{releaseDate?: string, releaseName?: string, today: string}} query
 * @returns {{matches: Array, upcoming: Array}}
 */
/** Unreleased, unarchived versions, soonest first (undated ones last). */
export function openVersions(versions) {
  return versions
    .filter((v) => !v.released && !v.archived)
    .map((v) => ({
      id: String(v.id),
      name: v.name,
      releaseDate: v.releaseDate ? toDay(v.releaseDate) : null,
      description: v.description || '',
    }))
    .sort((a, b) => (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999'));
}

export function resolveScope(versions, { releaseDate, releaseName, today }) {
  const open = openVersions(versions);

  let matches = [];
  if (releaseName) {
    const wanted = normalise(releaseName);
    matches = open.filter((v) => normalise(v.name) === wanted);
    if (matches.length === 0) {
      matches = open.filter((v) => normalise(v.name).includes(wanted));
    }
    // A name wins over a date, but if both are given, narrow by date when that still leaves a match.
    if (releaseDate && matches.length > 1) {
      const byDate = matches.filter((v) => v.releaseDate === toDay(releaseDate));
      if (byDate.length > 0) matches = byDate;
    }
  } else if (releaseDate) {
    matches = open.filter((v) => v.releaseDate === toDay(releaseDate));
  }

  const upcoming = open
    .filter((v) => v.releaseDate && calendarDaysBetween(today, v.releaseDate) >= 0)
    .sort((a, b) => a.releaseDate.localeCompare(b.releaseDate))
    .slice(0, 3);

  // No date and no name: the next upcoming release is the best guess.
  if (!releaseName && !releaseDate && upcoming.length > 0) {
    matches = [upcoming[0]];
  }

  return { matches, upcoming };
}
