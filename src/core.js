// ─── Core: media types, settings, i18n, small helpers ────────────────────────
//
// The whole point of this file is the MEDIA table below. The Python scripts this
// plugin replaces were two near-identical copies that differed only in which TMDB
// endpoint they hit and which JSON keys held the title/date/authors. Encoding those
// differences as data (instead of forking the code path) is what lets everything
// downstream — search, fetch, render, write — stay a single flow.

export const SEARCH_ICON = 'clapperboard';

// ─── Media types ──────────────────────────────────────────────────────────────
// `authors` returns the "who made this" list, which TMDB models differently per
// type: a movie has a Director in the crew, a show has created_by on the detail
// object. Both feed the same {{authors}} placeholder.
export const MEDIA = {
    movie: {
        id: 'movie',
        label: 'Фільм',
        labelPlural: 'Фільми',
        icon: 'film',
        path: 'movie',
        yearParam: 'year',
        titleKey: 'title',
        originalTitleKey: 'original_title',
        dateKey: 'release_date',
        authors: (loc, en) => (en.credits?.crew || loc.credits?.crew || [])
            .filter(c => c.job === 'Director').map(c => c.name),
        runtime: d => d.runtime || '',
    },
    tv: {
        id: 'tv',
        label: 'Серіал',
        labelPlural: 'Серіали',
        icon: 'tv',
        path: 'tv',
        yearParam: 'first_air_date_year',
        titleKey: 'name',
        originalTitleKey: 'original_name',
        dateKey: 'first_air_date',
        authors: (loc, en) => ((en.created_by || loc.created_by || []).map(c => c.name)),
        // TMDB has been emptying episode_run_time on a lot of shows (Breaking Bad
        // returns []), so fall back to the runtime of the most recent episode.
        runtime: d => (d.episode_run_time && d.episode_run_time[0])
            || (d.last_episode_to_air && d.last_episode_to_air.runtime)
            || '',
    },
};
export const MEDIA_TYPES = ['movie', 'tv'];

// ─── Default note templates ───────────────────────────────────────────────────
// Shaped for Obsidian Bases: every field a base needs to filter, sort or group by
// lives in the frontmatter as a flat property. `cover` is deliberately a bare
// filename rather than an "![[embed]]" — a base's `image: note.cover` resolves a
// path, and an embed string would leave the cards blank.
// Everything here is editable in settings; see PLACEHOLDERS for the vocabulary.
export const DEFAULT_MOVIE_TEMPLATE = `---
id: {{tmdb_id}}
title: "{{title_en}}"
titleUA: "{{title_local}}"
year: {{year}}
release_date: {{release_date}}
runtime: {{runtime}}
cover: "{{poster_file}}"
views: 0
rating:
---
## Загальна інформація
Жанри: {{genres_en}}
Рік: {{year}}
Режисер: {{directors}}
## Опис
{{overview}}
## У головних ролях
{{cast}}
`;

export const DEFAULT_TV_TEMPLATE = `---
id: {{tmdb_id}}
title: "{{title_en}}"
titleUA: "{{title_local}}"
year: {{year}}
release_date: {{release_date}}
cover: "{{poster_file}}"
views: 0
status: backlog
rating:
---
## Загальна інформація
Жанри: {{genres_en}}
Рік: {{year}}
Автори: {{creators}}
## Опис
{{overview}}
## У головних ролях
{{cast}}
`;

// Documented in the settings tab. `linked` marks the ones that honour the
// wiki-link toggles (each also has a *_plain twin that never links).
export const PLACEHOLDERS = [
    ['tmdb_id', 'ID на TMDB'],
    ['imdb_id', 'ID на IMDb (напр. tt0133093)'],
    ['title_en', 'Назва англійською'],
    ['title_local', 'Назва основною мовою'],
    ['title', 'Те саме, що title_local'],
    ['original_title', 'Оригінальна назва'],
    ['year', 'Рік виходу'],
    ['release_date', 'Повна дата виходу (РРРР-ММ-ДД)'],
    ['runtime', 'Тривалість у хвилинах (для серіалів — серії)'],
    ['genres', 'Жанри основною мовою [linked]'],
    ['genres_en', 'Жанри англійською [linked]'],
    ['directors', 'Режисери [linked]'],
    ['creators', 'Автори серіалу [linked]'],
    ['authors', 'Режисери або автори — залежно від типу [linked]'],
    ['cast', 'Акторський склад [linked]'],
    ['overview', 'Опис основною мовою'],
    ['overview_en', 'Опис англійською'],
    ['tagline', 'Слоган'],
    ['rating_tmdb', 'Оцінка TMDB (0–10)'],
    ['votes', 'Кількість голосів на TMDB'],
    ['seasons', 'Кількість сезонів (лише серіали)'],
    ['episodes', 'Кількість серій (лише серіали)'],
    ['countries', 'Країни виробництва'],
    ['poster_file', 'Ім’я файлу постера, напр. tt0133093.jpg'],
    ['url', 'Посилання на сторінку TMDB'],
    ['type', 'movie або tv'],
    ['type_label', 'Фільм або Серіал'],
    ['today', 'Сьогоднішня дата (РРРР-ММ-ДД)'],
];

// ─── Settings ─────────────────────────────────────────────────────────────────
export const DEFAULT_SETTINGS = {
    apiKey: '',
    language: 'uk-UA',          // TMDB locale for titles/overviews
    uiLanguage: 'auto',         // auto | uk | en
    castLimit: 10,

    downloadPosters: true,
    posterSize: 'w600_and_h900_bestv2',
    resizePosters: true,        // when TMDB has no ready 600x900, resize the original
    posterName: 'imdb',         // imdb | tmdb | title

    idField: 'id',              // frontmatter key holding the TMDB id
    preserveKeys: ['views', 'rating', 'status', 'tags'],

    updateBody: false,          // on re-sync: rewrite the note body too, not just frontmatter
    openAfterCreate: true,
    wikilinkGenres: true,
    wikilinkPeople: true,

    // Ledger of titles a library sync has already fetched, as { "movie:603": "2026-07-27" }.
    // It lives here rather than in the notes on purpose: a `synced:` property would show
    // up in every base's column list for no benefit. Keyed by TMDB id, so renaming or
    // moving a note doesn't cost a re-fetch.
    syncState: {},
    lastSyncAt: '',

    types: {
        movie: {
            folder: 'Library/Shelves/Movies',
            posterFolder: 'Assets/Library/Movies',
            filename: '{{title_en}} ({{year}})',
            template: DEFAULT_MOVIE_TEMPLATE,
        },
        tv: {
            folder: 'Library/Shelves/Shows',
            posterFolder: 'Assets/Library/Shows',
            filename: '{{title_en}} ({{year}})',
            template: DEFAULT_TV_TEMPLATE,
        },
    },
};

export function mergeSettings(saved) {
    const s = Object.assign({}, DEFAULT_SETTINGS, saved || {});
    s.preserveKeys = (s.preserveKeys || []).slice();
    // Copy, never alias: DEFAULT_SETTINGS.syncState would otherwise accumulate entries
    // and leak across vaults in the same session.
    s.syncState = Object.assign({}, s.syncState);
    s.types = {};
    for (const type of MEDIA_TYPES) {
        s.types[type] = Object.assign({}, DEFAULT_SETTINGS.types[type], (saved && saved.types && saved.types[type]) || {});
    }
    return s;
}

// ─── i18n ─────────────────────────────────────────────────────────────────────
// Ukrainian is the source language; EN below is the override map. Adding another
// language means adding one more dictionary and a case in applyConfig().
const EN = {
    'Фільм': 'Movie', 'Фільми': 'Movies', 'Серіал': 'TV show', 'Серіали': 'TV shows',
    'Пошук у TMDB': 'Search TMDB', 'Додати фільм': 'Add movie', 'Додати серіал': 'Add TV show',
    'Оновити нотатку з TMDB': 'Refresh note from TMDB',
    'Назва': 'Title', 'Рік': 'Year', 'Тип': 'Type', 'Усе': 'All',
    'Нічого не знайдено': 'Nothing found', 'Почніть вводити назву': 'Start typing a title',
    'Пошук…': 'Searching…', 'Завантаження…': 'Loading…',
    'Не вказано API-ключ TMDB': 'TMDB API key is not set',
    'Невірний API-ключ TMDB': 'Invalid TMDB API key',
    'Створено': 'Created', 'Оновлено': 'Updated', 'Постер збережено': 'Poster saved',
    'Помилка': 'Error', 'Немає активної нотатки': 'No active note',
    'У нотатці немає TMDB id': 'The note has no TMDB id',
};

let uiLang = 'uk';
export function applyConfig(settings) {
    const pref = settings.uiLanguage || 'auto';
    if (pref === 'uk' || pref === 'en') { uiLang = pref; return; }
    let detected = 'uk';
    try {
        detected = window.localStorage.getItem('language') || navigator.language || 'uk';
    } catch { /* localStorage unavailable — fall back to Ukrainian */ }
    uiLang = String(detected).toLowerCase().startsWith('uk') ? 'uk' : 'en';
}
export function t(str) { return uiLang === 'en' ? (EN[str] || str) : str; }

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Same forbidden set as the Python `sanitize_filename`, plus the trailing dots and
// spaces Windows silently strips (which would desync the note name from its link).
export function sanitizeFilename(name) {
    return String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[. ]+$/, '').trim();
}

export function normalizePath(p) {
    return String(p || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/');
}

export function joinPath(...parts) {
    return parts.map(normalizePath).filter(Boolean).join('/');
}

export function todayISO() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function yearOf(dateStr) {
    return dateStr ? String(dateStr).slice(0, 4) : '';
}

export function pageUrl(type, id) {
    return `https://www.themoviedb.org/${MEDIA[type].path}/${id}`;
}

// The `cover` property normally holds a bare filename, but notes written before the
// Bases-friendly format used "![[name.jpg]]" — read both so a first library sync can
// tell which posters are genuinely missing.
export function coverFilename(value) {
    if (!value) return '';
    const raw = String(value).trim();
    const embed = /!?\[\[([^\]|]+)/.exec(raw);
    return (embed ? embed[1] : raw).trim();
}

// Purely local check used when planning a sync — no network, no TMDB id needed.
export function posterMissing(app, settings, type, coverValue) {
    if (!settings.downloadPosters) return false;
    const name = coverFilename(coverValue);
    if (!name) return true;
    return !app.vault.getAbstractFileByPath(joinPath(settings.types[type].posterFolder, name));
}
