// ─── TMDB API client ─────────────────────────────────────────────────────────
//
// Everything goes through obsidian.requestUrl rather than fetch: it runs outside
// the page's origin, so there is no CORS preflight, and it works identically on
// desktop and mobile.

import * as obsidian from 'obsidian';
import { MEDIA, t } from './core.js';

const BASE = 'https://api.themoviedb.org/3';
const IMG_BASE = 'https://image.tmdb.org/t/p';

export class TmdbError extends Error {}

// TMDB issues two credential shapes: the classic v3 key (32 hex chars, passed as
// ?api_key=) and a v4 read token (a JWT, passed as a Bearer header). Accept both so
// nobody has to care which one they copied out of the dashboard.
function isBearer(key) { return /^ey[A-Za-z0-9_-]+\./.test(key.trim()); }

const sleep = ms => new Promise(r => setTimeout(r, ms));

// A single interactive lookup never hits the rate limit, but a full-library sync fires
// hundreds of requests, so a 429 is retried with backoff rather than surfaced as an
// error that would abort one title mid-run.
const RATE_LIMIT_RETRIES = 3;

async function request(apiKey, endpoint, params = {}) {
    const key = (apiKey || '').trim();
    if (!key) throw new TmdbError(t('Не вказано API-ключ TMDB'));

    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') query.set(k, String(v));
    }
    const headers = { Accept: 'application/json' };
    if (isBearer(key)) headers.Authorization = `Bearer ${key}`;
    else query.set('api_key', key);
    const url = `${BASE}${endpoint}?${query}`;

    for (let attempt = 0; ; attempt++) {
        let res;
        try {
            res = await obsidian.requestUrl({ url, method: 'GET', headers, throw: false });
        } catch (e) {
            throw new TmdbError(`${t('Помилка')}: ${e.message}`);
        }

        if (res.status === 429 && attempt < RATE_LIMIT_RETRIES) {
            const retryAfter = Number(res.headers?.['retry-after'] || res.headers?.['Retry-After']);
            await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * (attempt + 1));
            continue;
        }

        if (res.status === 401) throw new TmdbError(t('Невірний API-ключ TMDB'));
        if (res.status === 404) throw new TmdbError('TMDB: 404 — не знайдено');
        if (res.status === 429) throw new TmdbError('TMDB: перевищено ліміт запитів, спробуйте за хвилину');
        if (res.status >= 400) {
            const msg = res.json && res.json.status_message ? res.json.status_message : `HTTP ${res.status}`;
            throw new TmdbError(`TMDB: ${msg}`);
        }
        return res.json;
    }
}

// `type` is 'movie', 'tv' or 'multi'. Multi-search is what makes a single entry
// point possible — one field finds both kinds, and each result carries its own
// media_type. Year filtering only applies to the typed searches, since TMDB has no
// year parameter for /search/multi.
export async function search(apiKey, type, query, year, language) {
    const params = { query, language, include_adult: false };
    let endpoint;
    if (type === 'multi') {
        endpoint = '/search/multi';
    } else {
        endpoint = `/search/${MEDIA[type].path}`;
        if (year) params[MEDIA[type].yearParam] = year;
    }
    const json = await request(apiKey, endpoint, params);
    const results = (json.results || [])
        .map(r => normalizeResult(r, type))
        .filter(Boolean);
    // /search/multi ranks people alongside titles; drop anything we can't open.
    return results.filter(r => MEDIA[r.type]);
}

function normalizeResult(raw, requestedType) {
    const type = requestedType === 'multi' ? raw.media_type : requestedType;
    const m = MEDIA[type];
    if (!m) return null;
    return {
        type,
        id: raw.id,
        title: raw[m.titleKey] || raw[m.originalTitleKey] || '',
        date: raw[m.dateKey] || '',
        overview: raw.overview || '',
        posterPath: raw.poster_path || '',
        rating: raw.vote_average || 0,
    };
}

// One round trip per language instead of the four the Python scripts made:
// append_to_response folds credits and external_ids into the localized call, and
// the English call exists only because the templates want English titles/genres.
export async function details(apiKey, type, id, language) {
    const path = MEDIA[type].path;
    const [loc, en] = await Promise.all([
        request(apiKey, `/${path}/${id}`, { language, append_to_response: 'credits,external_ids' }),
        request(apiKey, `/${path}/${id}`, { language: 'en-US', append_to_response: 'credits' }),
    ]);
    return { loc, en };
}

export function posterUrl(posterPath, size) {
    return posterPath ? `${IMG_BASE}/${size}${posterPath}` : '';
}
export function thumbUrl(posterPath) {
    return posterUrl(posterPath, 'w92');
}

// Fetch the poster bytes. TMDB usually has a ready-made 600x900 derivative; when it
// doesn't (older or oddly-sized artwork) it 404s that size, and we fall back to the
// original and resize locally — the same two-step the Python version did with PIL,
// here via canvas.
export async function fetchPoster(posterPath, size, allowResize) {
    if (!posterPath) return null;

    const primary = await obsidian.requestUrl({ url: posterUrl(posterPath, size), method: 'GET', throw: false });
    if (primary.status === 200) return primary.arrayBuffer;

    const original = await obsidian.requestUrl({ url: posterUrl(posterPath, 'original'), method: 'GET', throw: false });
    if (original.status !== 200) return null;
    if (!allowResize) return original.arrayBuffer;

    try {
        return await resizeJpeg(original.arrayBuffer, 600, 900);
    } catch {
        return original.arrayBuffer;   // resizing is a nicety; never lose the poster over it
    }
}

async function resizeJpeg(arrayBuffer, w, h) {
    const bitmap = await createImageBitmap(new Blob([arrayBuffer]));
    let blob;
    if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(w, h);
        canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
        blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    } else {
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
        blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.92));
    }
    bitmap.close?.();
    if (!blob) throw new Error('canvas produced no blob');
    return await blob.arrayBuffer();
}
