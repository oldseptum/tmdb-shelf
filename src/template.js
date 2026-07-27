// ─── Field extraction, template rendering, frontmatter merging ───────────────

import { MEDIA, pageUrl, sanitizeFilename, todayISO, yearOf } from './core.js';

// Build the placeholder map for one title. Every list gets two forms: the plain
// text and the wiki-linked one the templates use by default, because genres and
// people are notes of their own in this kind of library.
export function buildFields(type, loc, en, settings) {
    const m = MEDIA[type];
    const link = (names, on) => (names || [])
        .filter(Boolean)
        .map(n => (on ? `[[${n}]]` : n))
        .join(', ');

    const externalIds = loc.external_ids || {};
    const imdbId = externalIds.imdb_id || loc.imdb_id || '';
    const tmdbId = loc.id;

    const genresLocal = (loc.genres || []).map(g => g.name);
    const genresEn = (en.genres || []).map(g => g.name);
    const authors = m.authors(loc, en);
    const cast = ((en.credits && en.credits.cast) || (loc.credits && loc.credits.cast) || [])
        .slice(0, Math.max(0, Number(settings.castLimit) || 0))
        .map(c => c.name);

    const titleEn = en[m.titleKey] || loc[m.titleKey] || 'Unknown';
    const titleLocal = loc[m.titleKey] || titleEn;
    const releaseDate = loc[m.dateKey] || en[m.dateKey] || '';

    const fields = {
        tmdb_id: tmdbId,
        imdb_id: imdbId,
        title: titleLocal,
        title_en: titleEn,
        title_local: titleLocal,
        original_title: loc[m.originalTitleKey] || '',
        year: yearOf(releaseDate),
        release_date: releaseDate,
        runtime: m.runtime(loc) || m.runtime(en) || '',
        overview: loc.overview || en.overview || 'Опис відсутній',
        overview_en: en.overview || '',
        tagline: loc.tagline || en.tagline || '',
        rating_tmdb: loc.vote_average ? Number(loc.vote_average).toFixed(1) : '',
        votes: loc.vote_count || 0,
        seasons: loc.number_of_seasons || '',
        episodes: loc.number_of_episodes || '',
        countries: (loc.production_countries || []).map(c => c.name).join(', '),
        url: pageUrl(type, tmdbId),
        type,
        type_label: m.label,
        today: todayISO(),

        genres: link(genresLocal, settings.wikilinkGenres),
        genres_en: link(genresEn, settings.wikilinkGenres),
        genres_plain: genresLocal.join(', '),
        genres_en_plain: genresEn.join(', '),
        cast: link(cast, settings.wikilinkPeople),
        cast_plain: cast.join(', '),
        authors: link(authors, settings.wikilinkPeople),
        authors_plain: authors.join(', '),
    };

    // {{directors}} and {{creators}} are aliases of {{authors}} that only fill in for
    // their own media type, so one shared template can address either explicitly.
    fields.directors = type === 'movie' ? fields.authors : '';
    fields.creators = type === 'tv' ? fields.authors : '';
    fields.directors_plain = type === 'movie' ? fields.authors_plain : '';
    fields.creators_plain = type === 'tv' ? fields.authors_plain : '';

    // The poster is stored under a stable id so the note's cover link keeps working
    // even if the note itself is renamed. IMDb ids are preferred (they're what the
    // existing library uses); TMDB ids are the fallback when IMDb has no entry.
    fields.poster_basename = posterBasename(settings, fields);
    fields.poster_file = `${fields.poster_basename}.jpg`;
    fields.poster_path = loc.poster_path || '';

    return fields;
}

function posterBasename(settings, fields) {
    if (settings.posterName === 'tmdb') return String(fields.tmdb_id);
    if (settings.posterName === 'title') return sanitizeFilename(`${fields.title_en} (${fields.year})`);
    return String(fields.imdb_id || fields.tmdb_id);
}

// Substitute {{placeholders}}. A placeholder wrapped in double quotes is treated as a
// YAML scalar and escaped accordingly — without this, a title containing a quote
// (there are plenty: 'Salem's Lot) would produce a note Obsidian can't parse.
// Unknown placeholders are deliberately left in place so typos are visible.
export function render(template, fields) {
    let out = String(template);
    out = out.replace(/"\{\{\s*([a-z0-9_]+)\s*\}\}"/gi, (whole, key) =>
        (key in fields ? `"${yamlEscape(fields[key])}"` : whole));
    out = out.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (whole, key) =>
        (key in fields ? String(fields[key] ?? '') : whole));
    return out;
}

function yamlEscape(value) {
    return String(value ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/[\r\n]+/g, ' ');
}

// Unlike the note body, a filename must never carry an unresolved {{placeholder}} —
// a typo in the setting would otherwise create files literally named "{{titel}}.md".
// Strip them, then fall back to the TMDB id if nothing usable is left.
export function renderFilename(template, fields) {
    const name = render(template, fields)
        .replace(/\{\{\s*[a-z0-9_]*\s*\}\}/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    return `${sanitizeFilename(name) || `tmdb-${fields.tmdb_id}`}.md`;
}

// ─── Frontmatter ──────────────────────────────────────────────────────────────

export function splitFrontmatter(content) {
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content);
    if (!m) return { frontmatter: null, body: content };
    return { frontmatter: m[1], body: content.slice(m[0].length) };
}

// Parse a flat frontmatter block into ordered entries, keeping each key's raw text
// (including any indented continuation lines) so list values survive a round trip
// untouched. This is not a YAML parser and doesn't need to be — it only has to know
// where one key's block ends and the next begins.
function parseEntries(frontmatter) {
    const entries = [];
    let current = null;
    for (const line of String(frontmatter || '').split(/\r?\n/)) {
        const m = /^([A-Za-z0-9_@$.-]+)\s*:(.*)$/.exec(line);
        if (m) {
            current = { key: m[1], lines: [line] };
            entries.push(current);
        } else if (current) {
            current.lines.push(line);
        }
    }
    return entries;
}

// Fresh TMDB metadata wins for everything except the keys the user owns — watch
// counts, ratings, status. Keys they added by hand and the template knows nothing
// about are appended rather than dropped.
export function mergeFrontmatter(oldFm, newFm, preserveKeys) {
    const preserve = new Set(preserveKeys || []);
    const oldEntries = parseEntries(oldFm);
    const newEntries = parseEntries(newFm);
    const oldByKey = new Map(oldEntries.map(e => [e.key, e]));
    const newKeys = new Set(newEntries.map(e => e.key));

    const merged = newEntries.map(e =>
        (preserve.has(e.key) && oldByKey.has(e.key) ? oldByKey.get(e.key) : e));
    for (const e of oldEntries) if (!newKeys.has(e.key)) merged.push(e);

    return merged.map(e => e.lines.join('\n')).join('\n');
}
