// Pure-logic tests: template rendering, filename building, frontmatter merging and
// field extraction. These modules deliberately import nothing from 'obsidian', so the
// whole content pipeline is checkable outside the app.

import assert from 'node:assert/strict';
import { DEFAULT_MOVIE_TEMPLATE, DEFAULT_SETTINGS, DEFAULT_TV_TEMPLATE, coverFilename, sanitizeFilename } from '../src/core.js';
import { buildFields, mergeFrontmatter, render, renderFilename, splitFrontmatter } from '../src/template.js';
import { planSync, runSync, summarize } from '../src/sync.js';

let passed = 0;
const pending = [];
const test = (name, fn) => {
    try {
        const r = fn();
        if (r && typeof r.then === 'function') {
            pending.push(r.then(() => { passed++; }, e => {
                console.error(`✗ ${name}\n  ${e.message}`);
                process.exitCode = 1;
            }));
        } else {
            passed++;
        }
    } catch (e) {
        console.error(`✗ ${name}\n  ${e.message}`);
        process.exitCode = 1;
    }
};

const S = DEFAULT_SETTINGS;

// ── fixtures ─────────────────────────────────────────────────────────────────
const movieLoc = {
    id: 603,
    imdb_id: 'tt0133093',
    title: 'Матриця',
    original_title: 'The Matrix',
    release_date: '1999-03-30',
    runtime: 136,
    overview: 'Хакер дізнається правду про світ.',
    poster_path: '/abc.jpg',
    vote_average: 8.213,
    vote_count: 25000,
    genres: [{ name: 'Бойовик' }],
    external_ids: { imdb_id: 'tt0133093' },
    credits: { crew: [], cast: [] },
};
const movieEn = {
    id: 603,
    title: 'The Matrix',
    overview: 'A hacker learns the truth.',
    genres: [{ name: 'Action' }, { name: 'Science Fiction' }],
    credits: {
        crew: [{ job: 'Director', name: 'Lana Wachowski' }, { job: 'Writer', name: 'Nobody' }],
        cast: [{ name: 'Keanu Reeves' }, { name: 'Carrie-Anne Moss' }],
    },
};
const tvLoc = {
    id: 1396,
    name: 'Пуститися берега',
    original_name: 'Breaking Bad',
    first_air_date: '2008-01-20',
    episode_run_time: [47],
    number_of_seasons: 5,
    number_of_episodes: 62,
    overview: 'Учитель хімії.',
    poster_path: '/bb.jpg',
    genres: [{ name: 'Драма' }],
    external_ids: { imdb_id: 'tt0903747' },
    credits: { cast: [] },
};
const tvEn = {
    id: 1396,
    name: 'Breaking Bad',
    genres: [{ name: 'Drama' }],
    created_by: [{ name: 'Vince Gilligan' }],
    credits: { cast: [{ name: 'Bryan Cranston' }] },
};

// ── field extraction ─────────────────────────────────────────────────────────
test('movie fields', () => {
    const f = buildFields('movie', movieLoc, movieEn, S);
    assert.equal(f.title_en, 'The Matrix');
    assert.equal(f.title_local, 'Матриця');
    assert.equal(f.year, '1999');
    assert.equal(f.runtime, 136);
    assert.equal(f.imdb_id, 'tt0133093');
    assert.equal(f.poster_file, 'tt0133093.jpg');
    assert.equal(f.genres_en, '[[Action]], [[Science Fiction]]');
    assert.equal(f.genres_en_plain, 'Action, Science Fiction');
    assert.equal(f.directors, '[[Lana Wachowski]]');
    assert.equal(f.creators, '', 'creators must stay empty for movies');
    assert.equal(f.cast, '[[Keanu Reeves]], [[Carrie-Anne Moss]]');
    assert.equal(f.rating_tmdb, '8.2');
    assert.equal(f.url, 'https://www.themoviedb.org/movie/603');
});

test('tv fields use the show-shaped keys', () => {
    const f = buildFields('tv', tvLoc, tvEn, S);
    assert.equal(f.title_en, 'Breaking Bad');
    assert.equal(f.title_local, 'Пуститися берега');
    assert.equal(f.year, '2008');
    assert.equal(f.runtime, 47);
    assert.equal(f.imdb_id, 'tt0903747', 'tv imdb id comes from external_ids');
    assert.equal(f.creators, '[[Vince Gilligan]]');
    assert.equal(f.directors, '');
    assert.equal(f.seasons, 5);
    assert.equal(f.episodes, 62);
});

test('tv runtime falls back when episode_run_time is empty', () => {
    // TMDB returns [] here for a growing number of shows.
    const stripped = { ...tvLoc, episode_run_time: [], last_episode_to_air: { runtime: 52 } };
    assert.equal(buildFields('tv', stripped, tvEn, S).runtime, 52);
    assert.equal(buildFields('tv', { ...tvLoc, episode_run_time: [] }, tvEn, S).runtime, '');
});

test('people come from the English payload, not the localized one', () => {
    // Requesting language=uk-UA translates person names too ("Браян Кренстон"), which
    // would break [[wikilinks]] against the existing library. English must win.
    const localized = {
        ...movieLoc,
        credits: {
            crew: [{ job: 'Director', name: 'Лана Вачовскі' }],
            cast: [{ name: 'Кіану Рівз' }],
        },
    };
    const f = buildFields('movie', localized, movieEn, S);
    assert.equal(f.directors, '[[Lana Wachowski]]');
    assert.equal(f.cast, '[[Keanu Reeves]], [[Carrie-Anne Moss]]');

    const tvLocalized = { ...tvLoc, created_by: [{ name: 'Вінс Ґілліґан' }] };
    assert.equal(buildFields('tv', tvLocalized, tvEn, S).creators, '[[Vince Gilligan]]');
});

test('castLimit is honoured', () => {
    const f = buildFields('movie', movieLoc, movieEn, { ...S, castLimit: 1 });
    assert.equal(f.cast, '[[Keanu Reeves]]');
});

test('wikilinks can be turned off', () => {
    const f = buildFields('movie', movieLoc, movieEn, { ...S, wikilinkGenres: false, wikilinkPeople: false });
    assert.equal(f.genres_en, 'Action, Science Fiction');
    assert.equal(f.cast, 'Keanu Reeves, Carrie-Anne Moss');
});

test('poster name falls back to tmdb id when imdb is missing', () => {
    const noImdb = { ...movieLoc, imdb_id: '', external_ids: {} };
    assert.equal(buildFields('movie', noImdb, movieEn, S).poster_file, '603.jpg');
    assert.equal(buildFields('movie', movieLoc, movieEn, { ...S, posterName: 'tmdb' }).poster_file, '603.jpg');
});

// ── rendering ────────────────────────────────────────────────────────────────
test('default movie template renders', () => {
    const out = render(DEFAULT_MOVIE_TEMPLATE, buildFields('movie', movieLoc, movieEn, S));
    assert.match(out, /^---\nid: 603\n/);
    assert.match(out, /title: "The Matrix"/);
    assert.match(out, /titleUA: "Матриця"/);
    assert.match(out, /cover: "tt0133093\.jpg"/, 'bare filename, not an embed — Bases needs a path');
    assert.match(out, /Режисер: \[\[Lana Wachowski\]\]/);
    assert.ok(!out.includes('{{'), 'no placeholder may survive');
});

test('default tv template renders', () => {
    const out = render(DEFAULT_TV_TEMPLATE, buildFields('tv', tvLoc, tvEn, S));
    assert.match(out, /status: backlog/);
    assert.match(out, /Автори: \[\[Vince Gilligan\]\]/);
    assert.ok(!out.includes('{{'));
});

test('quoted placeholders are YAML-escaped', () => {
    const f = buildFields('movie', { ...movieLoc, title: 'Дім "жахів"' }, { ...movieEn, title: `'Salem's Lot` }, S);
    const out = render('title: "{{title_en}}"\nua: "{{title_local}}"\nbare: {{title_en}}\n', f);
    assert.match(out, /title: "'Salem's Lot"/);
    assert.match(out, /ua: "Дім \\"жахів\\""/, 'inner quotes must be escaped inside a quoted scalar');
    assert.match(out, /bare: 'Salem's Lot/, 'a bare placeholder is left verbatim');
});

test('unknown placeholders are left visible', () => {
    assert.equal(render('a {{nope}} b', { x: 1 }), 'a {{nope}} b');
});

test('filenames drop characters that break paths', () => {
    assert.equal(sanitizeFilename('Face/Off: The "Movie"?'), 'FaceOff The Movie');
    const f = buildFields('movie', movieLoc, movieEn, S);
    assert.equal(renderFilename('{{title_en}} ({{year}})', f), 'The Matrix (1999).md');
    assert.equal(renderFilename('{{nothing}}', { tmdb_id: 7 }), 'tmdb-7.md', 'never produce an empty filename');
});

// ── frontmatter ──────────────────────────────────────────────────────────────
test('splitFrontmatter separates properties from body', () => {
    const { frontmatter, body } = splitFrontmatter('---\na: 1\nb: 2\n---\nтекст\n');
    assert.equal(frontmatter, 'a: 1\nb: 2');
    assert.equal(body, 'текст\n');
    assert.equal(splitFrontmatter('no fm').frontmatter, null);
});

test('merge keeps user-owned keys and refreshes the rest', () => {
    const oldFm = 'id: 603\ntitle: "Old"\nviews: 4\nrating: 9\nstatus: watched';
    const newFm = 'id: 603\ntitle: "The Matrix"\nviews: 0\nrating:\nstatus: backlog';
    const out = mergeFrontmatter(oldFm, newFm, ['views', 'rating', 'status']);
    assert.match(out, /title: "The Matrix"/, 'metadata is refreshed');
    assert.match(out, /views: 4/, 'watch count survives');
    assert.match(out, /rating: 9/);
    assert.match(out, /status: watched/);
});

test('merge preserves hand-added keys and multi-line values', () => {
    const oldFm = 'id: 603\nviews: 2\nmy_tags:\n  - улюблене\n  - переглянути';
    const newFm = 'id: 603\nviews: 0';
    const out = mergeFrontmatter(oldFm, newFm, ['views']);
    assert.match(out, /views: 2/);
    assert.match(out, /my_tags:\n {2}- улюблене\n {2}- переглянути/, 'list values round-trip intact');
});

test('CRLF notes round-trip through split and merge', () => {
    // The real library was written with Windows line endings; `.` never matches \r in
    // JS, so any regex that forgets about it silently sees no properties at all.
    const crlf = '---\r\nid: 603\r\ntitle: "Old"\r\nviews: 4\r\n---\r\nМій текст.\r\n';
    const { frontmatter, body } = splitFrontmatter(crlf);
    assert.equal(body, 'Мій текст.\r\n');

    const merged = mergeFrontmatter(frontmatter, 'id: 603\ntitle: "The Matrix"\nviews: 0', ['views']);
    assert.match(merged, /title: "The Matrix"/);
    assert.match(merged, /views: 4/, 'the id must be found despite the trailing \\r');
    assert.ok(!merged.includes('\r'), 'merge normalizes to LF; the writer restores CRLF');
});

test('an empty preserve list means TMDB wins outright', () => {
    const out = mergeFrontmatter('views: 9', 'views: 0', []);
    assert.equal(out, 'views: 0');
});

// ── library sync ─────────────────────────────────────────────────────────────

// Minimal vault: notes keyed by path with their frontmatter, plus a set of files that
// exist (used for the poster-on-disk check).
function fakeApp(notes, existingFiles = []) {
    const present = new Set(existingFiles);
    return {
        vault: {
            getMarkdownFiles: () => notes.map(n => ({ path: n.path, basename: n.path.split('/').pop().replace(/\.md$/, '') })),
            getAbstractFileByPath: p => (present.has(p) ? { path: p } : null),
        },
        metadataCache: {
            getFileCache: file => {
                const n = notes.find(x => x.path === file.path);
                return n && n.fm ? { frontmatter: n.fm } : null;
            },
        },
    };
}

const syncSettings = (over = {}) => ({ ...DEFAULT_SETTINGS, syncState: {}, ...over });

test('cover property is read as a filename in both formats', () => {
    assert.equal(coverFilename('tt0133093.jpg'), 'tt0133093.jpg');
    assert.equal(coverFilename('"tt0133093.jpg"'), '"tt0133093.jpg"');
    assert.equal(coverFilename('![[tt0133093.jpg]]'), 'tt0133093.jpg', 'legacy embeds still resolve');
    assert.equal(coverFilename('[[tt0133093.jpg|постер]]'), 'tt0133093.jpg');
    assert.equal(coverFilename(''), '');
});

test('plan picks up every note with an id, split by type', () => {
    const app = fakeApp([
        { path: 'Library/Shelves/Movies/A (1999).md', fm: { id: 1, cover: 'tt1.jpg' } },
        { path: 'Library/Shelves/Movies/B (2001).md', fm: { id: 2, cover: 'tt2.jpg' } },
        { path: 'Library/Shelves/Shows/C (2008).md', fm: { id: 3, cover: 'tt3.jpg' } },
        { path: 'Somewhere/Else.md', fm: { id: 4 } },
    ]);
    const plan = planSync(app, syncSettings(), false);
    assert.equal(plan.queued.length, 3, 'notes outside the library folders are ignored');
    assert.equal(plan.byType.movie, 2);
    assert.equal(plan.byType.tv, 1);
    assert.equal(plan.requestEstimate, 3 * 2 + 3, '2 detail calls each + a poster for all three');
});

test('notes without a TMDB id are reported, not queued', () => {
    const app = fakeApp([
        { path: 'Library/Shelves/Movies/Manual.md', fm: { title: 'написано вручну' } },
        { path: 'Library/Shelves/Movies/Empty.md', fm: { id: '' } },
        { path: 'Library/Shelves/Movies/NoFm.md' },
    ]);
    const plan = planSync(app, syncSettings(), false);
    assert.equal(plan.queued.length, 0);
    assert.equal(plan.noId.length, 3);
});

test('a second run skips what the ledger already has', () => {
    const notes = [
        { path: 'Library/Shelves/Movies/A (1999).md', fm: { id: 1, cover: 'tt1.jpg' } },
        { path: 'Library/Shelves/Movies/B (2001).md', fm: { id: 2, cover: 'tt2.jpg' } },
    ];
    const posters = ['Assets/Library/Movies/tt1.jpg', 'Assets/Library/Movies/tt2.jpg'];
    const settings = syncSettings({ syncState: { 'movie:1': '2026-07-27' } });

    const plan = planSync(fakeApp(notes, posters), settings, false);
    assert.equal(plan.skipped.length, 1);
    assert.equal(plan.queued.length, 1);
    assert.equal(plan.queued[0].id, 2);
    assert.equal(plan.requestEstimate, 2, 'the skipped title costs nothing, and B has its poster');
});

test('a missing poster re-queues a title the ledger calls done', () => {
    const notes = [{ path: 'Library/Shelves/Movies/A (1999).md', fm: { id: 1, cover: 'tt1.jpg' } }];
    const settings = syncSettings({ syncState: { 'movie:1': '2026-07-27' } });

    // Poster on disk → skipped.
    assert.equal(planSync(fakeApp(notes, ['Assets/Library/Movies/tt1.jpg']), settings, false).queued.length, 0);
    // Poster deleted → queued again, because the ledger alone can lie.
    const replan = planSync(fakeApp(notes, []), settings, false);
    assert.equal(replan.queued.length, 1);
    assert.equal(replan.queued[0].needsPoster, true);
});

test('force ignores the ledger entirely', () => {
    const notes = [{ path: 'Library/Shelves/Movies/A (1999).md', fm: { id: 1, cover: 'tt1.jpg' } }];
    const settings = syncSettings({ syncState: { 'movie:1': '2026-07-27' } });
    const app = fakeApp(notes, ['Assets/Library/Movies/tt1.jpg']);
    assert.equal(planSync(app, settings, false).queued.length, 0);
    assert.equal(planSync(app, settings, true).queued.length, 1);
});

test('poster check is skipped when posters are turned off', () => {
    const notes = [{ path: 'Library/Shelves/Movies/A (1999).md', fm: { id: 1, cover: '' } }];
    const settings = syncSettings({ downloadPosters: false, syncState: { 'movie:1': '2026-07-27' } });
    assert.equal(planSync(fakeApp(notes, []), settings, false).queued.length, 0);
});

test('runSync processes every queued title and counts posters', async () => {
    const plan = {
        queued: Array.from({ length: 10 }, (_, i) => ({
            file: { basename: `T${i}` }, type: 'movie', id: i, needsPoster: true,
        })),
    };
    const seen = [];
    const report = await runSync(plan, async (type, id) => {
        seen.push(id);
        return { poster: id % 2 === 0 ? 'saved' : 'exists' };
    });
    assert.equal(report.updated, 10);
    assert.equal(report.posters, 5);
    assert.equal(report.failed.length, 0);
    assert.deepEqual(seen.sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 'each title exactly once');
});

test('one failing title does not abort the run', async () => {
    const plan = {
        queued: [1, 2, 3].map(id => ({ file: { basename: `T${id}` }, type: 'movie', id })),
    };
    const report = await runSync(plan, async (type, id) => {
        if (id === 2) throw new Error('TMDB: 404 — не знайдено');
        return { poster: 'skipped' };
    });
    assert.equal(report.updated, 2);
    assert.equal(report.failed.length, 1);
    assert.match(report.failed[0].message, /404/);
    assert.equal(report.failed[0].file.basename, 'T2');
});

test('cancelling stops the run and reports partial work', async () => {
    const token = { cancelled: false };
    const plan = {
        queued: Array.from({ length: 40 }, (_, i) => ({ file: { basename: `T${i}` }, type: 'movie', id: i })),
    };
    let calls = 0;
    const report = await runSync(plan, async () => {
        if (++calls === 8) token.cancelled = true;
        return { poster: 'skipped' };
    }, { token });

    assert.equal(report.cancelled, true);
    assert.ok(report.updated >= 8 && report.updated < 40, `stopped early, got ${report.updated}`);
    assert.ok(calls < 40, 'must not have fetched everything');
});

test('progress is reported for each title', async () => {
    const plan = { queued: [1, 2, 3].map(id => ({ file: { basename: `T${id}` }, type: 'movie', id })) };
    const ticks = [];
    await runSync(plan, async () => ({ poster: 'skipped' }), { onProgress: p => ticks.push(p.done) });
    assert.deepEqual(ticks.sort(), [1, 2, 3]);
});

test('summary reads sensibly', () => {
    assert.equal(summarize({ updated: 5, posters: 2, failed: [], cancelled: false }), 'оновлено 5 · постерів 2');
    assert.equal(summarize({ updated: 0, posters: 0, failed: [{}], cancelled: true }), 'оновлено 0 · помилок 1 · перервано');
});

await Promise.all(pending);
if (!process.exitCode) console.log(`✓ ${passed} tests passed`);
