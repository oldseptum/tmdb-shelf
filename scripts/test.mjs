// Pure-logic tests: template rendering, filename building, frontmatter merging and
// field extraction. These modules deliberately import nothing from 'obsidian', so the
// whole content pipeline is checkable outside the app.

import assert from 'node:assert/strict';
import { DEFAULT_MOVIE_TEMPLATE, DEFAULT_SETTINGS, DEFAULT_TV_TEMPLATE, sanitizeFilename } from '../src/core.js';
import { buildFields, mergeFrontmatter, render, renderFilename, splitFrontmatter } from '../src/template.js';

let passed = 0;
const test = (name, fn) => {
    try {
        fn();
        passed++;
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

test('an empty preserve list means TMDB wins outright', () => {
    const out = mergeFrontmatter('views: 9', 'views: 0', []);
    assert.equal(out, 'views: 0');
});

if (!process.exitCode) console.log(`✓ ${passed} tests passed`);
