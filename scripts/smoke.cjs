// End-to-end smoke test of the built bundle.
//
// Loads main.js with a stubbed 'obsidian' module and a fake in-memory vault, then runs
// the real import flow against canned TMDB responses. This catches everything the unit
// tests can't: bad imports, wrong API surface, broken write logic — without Obsidian.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// ── obsidian stub ────────────────────────────────────────────────────────────
class TFile {
    constructor(path) {
        this.path = path;
        this.extension = path.split('.').pop();
        this.basename = path.split('/').pop().replace(/\.md$/, '');
    }
}
class TFolder { constructor(path) { this.path = path; } }

const notices = [];
class Notice {
    constructor(msg) { this.msg = msg; notices.push(this); }
    setMessage(m) { this.msg = m; return this; }
    hide() {}
}

let requestHandler = () => ({ status: 404, json: {} });

// Obsidian runs in Electron, so the bundle may reach for window/localStorage.
global.window = { setTimeout, clearTimeout, localStorage: { getItem: () => 'uk' } };

const obsidianStub = {
    Plugin: class {
        constructor(app) { this.app = app; this.commands = []; this.ribbons = []; }
        addCommand(c) { this.commands.push(c); }
        addRibbonIcon(icon, title, cb) { this.ribbons.push({ icon, title, cb }); }
        addSettingTab() {}
        registerEvent() {}
        async loadData() { return this._data ?? null; }
        async saveData(d) { this._data = d; }
    },
    PluginSettingTab: class { constructor(app, plugin) { this.app = app; this.plugin = plugin; } },
    Modal: class { constructor(app) { this.app = app; } },
    Setting: class { constructor() {} },
    Notice,
    TFile,
    TFolder,
    Platform: { isMobile: false },
    setIcon() {},
    requestUrl: (opts) => Promise.resolve(requestHandler(opts)),
};

// The bundle is CommonJS, but package.json declares "type": "module", so plain
// require() would have Node parse it as ESM. Obsidian evaluates it as CJS; do the same
// here, handing it a require() that resolves 'obsidian' to the stub above.
function loadBundle() {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    const mod = { exports: {} };
    const fakeRequire = name => (name === 'obsidian' ? obsidianStub : require(name));
    new Function('module', 'exports', 'require', src)(mod, mod.exports, fakeRequire);
    return mod.exports;
}

// ── fake vault ───────────────────────────────────────────────────────────────
function makeApp() {
    const files = new Map();      // path -> { file, content }
    const folders = new Set();

    const vault = {
        getAbstractFileByPath: p => (files.has(p) ? files.get(p).file : (folders.has(p) ? new TFolder(p) : null)),
        async createFolder(p) {
            if (folders.has(p)) throw new Error('folder exists');
            // mimic Obsidian: parents must exist, so create the chain
            p.split('/').reduce((acc, part) => {
                const next = acc ? `${acc}/${part}` : part;
                folders.add(next);
                return next;
            }, '');
        },
        async create(p, content) {
            if (files.has(p)) throw new Error('file exists');
            const file = new TFile(p);
            files.set(p, { file, content });
            return file;
        },
        async createBinary(p, bytes) {
            if (files.has(p)) throw new Error('file exists');
            const file = new TFile(p);
            files.set(p, { file, content: bytes });
            return file;
        },
        async read(file) { return files.get(file.path).content; },
        async modify(file, content) { files.get(file.path).content = content; },
        // Atomic read-modify-write, the API the plugin actually uses for updates.
        async process(file, fn) {
            const entry = files.get(file.path);
            entry.content = fn(entry.content);
            return entry.content;
        },
        getMarkdownFiles: () => [...files.values()].map(v => v.file).filter(f => f.extension === 'md'),
        getAllLoadedFiles: () => [...folders].map(p => new TFolder(p)),
    };

    // Frontmatter cache good enough for the id lookup the plugin does.
    const metadataCache = {
        getFileCache(file) {
            const entry = files.get(file.path);
            if (!entry || typeof entry.content !== 'string') return null;
            const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(entry.content);
            if (!m) return null;
            const frontmatter = {};
            // Split on /\r?\n/, not '\n' — Obsidian's own parser is line-ending agnostic
            // and a harness that isn't would hide CRLF bugs instead of catching them.
            for (const line of m[1].split(/\r?\n/)) {
                const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
                if (kv) frontmatter[kv[1]] = kv[2].replace(/^"|"$/g, '');
            }
            return { frontmatter };
        },
    };

    return {
        app: { vault, metadataCache, workspace: { getActiveFile: () => null, getLeaf: () => ({ openFile: async () => {} }) } },
        files,
        folders,
    };
}

// ── canned TMDB responses ────────────────────────────────────────────────────
const MOVIE_UK = {
    id: 603, imdb_id: 'tt0133093', title: 'Матриця', original_title: 'The Matrix',
    release_date: '1999-03-30', runtime: 136, overview: 'Опис українською.',
    poster_path: '/abc.jpg', vote_average: 8.2, genres: [{ name: 'Бойовик' }],
    external_ids: { imdb_id: 'tt0133093' },
    credits: { crew: [{ job: 'Director', name: 'Лана Вачовскі' }], cast: [{ name: 'Кіану Рівз' }] },
};
const MOVIE_EN = {
    id: 603, title: 'The Matrix', overview: 'English overview.',
    genres: [{ name: 'Action' }, { name: 'Science Fiction' }],
    credits: { crew: [{ job: 'Director', name: 'Lana Wachowski' }], cast: [{ name: 'Keanu Reeves' }] },
};

function route(opts) {
    const url = opts.url;
    if (url.startsWith('https://image.tmdb.org/')) {
        return { status: 200, arrayBuffer: new Uint8Array([1, 2, 3]).buffer };
    }
    if (url.includes('/movie/603')) {
        return { status: 200, json: url.includes('language=en-US') ? MOVIE_EN : MOVIE_UK };
    }
    return { status: 404, json: { status_message: 'not found' } };
}

// ── run ──────────────────────────────────────────────────────────────────────
(async () => {
    const PluginClass = loadBundle().default;
    assert.ok(typeof PluginClass === 'function', 'bundle must default-export the plugin class');

    const { app, files } = makeApp();
    const plugin = new PluginClass(app);
    await plugin.onload();

    assert.ok(plugin.commands.length >= 4, `expected commands, got ${plugin.commands.length}`);
    assert.ok(plugin.commands.some(c => c.id === 'add-movie'));
    assert.ok(plugin.commands.some(c => c.id === 'refresh-note'));
    assert.ok(plugin.ribbons.length === 1);

    plugin.settings.apiKey = 'test-key';
    requestHandler = route;

    // ── first import: creates note + poster ──
    const file = await plugin.importTitle('movie', 603);
    assert.ok(file, `import failed: ${notices.map(n => n.msg).join(' | ')}`);
    assert.equal(file.path, 'Library/Shelves/Movies/The Matrix (1999).md');

    const note = files.get(file.path).content;
    assert.match(note, /^---\nid: 603\n/);
    assert.match(note, /title: "The Matrix"/);
    assert.match(note, /titleUA: "Матриця"/);
    assert.match(note, /runtime: 136/);
    assert.match(note, /cover: "tt0133093\.jpg"/);
    assert.match(note, /views: 0/);
    assert.match(note, /Жанри: \[\[Action\]\], \[\[Science Fiction\]\]/);
    assert.match(note, /Режисер: \[\[Lana Wachowski\]\]/, 'English credits, not localized ones');
    assert.match(note, /Опис українською\./);
    assert.ok(!note.includes('{{'), 'no unresolved placeholders');

    assert.ok(files.has('Assets/Library/Movies/tt0133093.jpg'), 'poster written');

    // ── the user then edits their own fields ──
    files.get(file.path).content = files.get(file.path).content
        .replace('views: 0', 'views: 3')
        .replace('rating:', 'rating: 9')
        + '\nМої нотатки про фільм.\n';

    // ── second import: updates metadata, keeps what is the user's ──
    const again = await plugin.importTitle('movie', 603);
    assert.equal(again.path, file.path, 'must reuse the existing note, not create a duplicate');
    // One frontmatter block means exactly two `---` fences and one id line — the update
    // must not stack a second block on top of the old one.
    assert.equal(files.get(file.path).content.match(/^---$/gm).length, 2, 'exactly one frontmatter block');
    assert.equal(files.get(file.path).content.match(/^id: /gm).length, 1);

    const updated = files.get(file.path).content;
    assert.match(updated, /views: 3/, 'watch count preserved');
    assert.match(updated, /rating: 9/, 'rating preserved');
    assert.match(updated, /Мої нотатки про фільм\./, 'user body preserved');
    assert.equal([...files.keys()].filter(k => k.endsWith('.md')).length, 1, 'no duplicate note');

    // ── refresh command path resolves the media type from the folder ──
    assert.equal(plugin.detectType(file, { id: '603' }), 'movie');
    assert.equal(plugin.detectType(new TFile('Library/Shelves/Shows/Breaking Bad (2008).md'), {}), 'tv');
    assert.equal(plugin.detectType(new TFile('Somewhere/Else.md'), {}), null);

    // ── the sync ledger ──
    // importTitle went through syncOne, so the title must now be marked as synced and
    // that must have been persisted to data.json.
    assert.ok(plugin.settings.syncState['movie:603'], 'ledger records the imported title');
    assert.ok(plugin._data && plugin._data.syncState['movie:603'], 'ledger is persisted');

    await plugin.finishSync({ updated: 2, posters: 1, failed: [], cancelled: false });
    assert.ok(plugin.settings.lastSyncAt, 'a run that updated something stamps the date');

    await plugin.resetSyncState();
    assert.deepEqual(plugin.settings.syncState, {}, 'reset clears the ledger');
    assert.equal(plugin.settings.lastSyncAt, '');
    assert.ok(files.has(file.path), 'reset must not touch the notes themselves');

    // A cleared ledger means the note is due for sync again — and syncOne re-marks it
    // without duplicating anything.
    await plugin.syncOne('movie', 603);
    assert.ok(plugin.settings.syncState['movie:603']);
    assert.equal([...files.keys()].filter(k => k.endsWith('.md')).length, 1);
    assert.match(files.get(file.path).content, /views: 3/, 'user fields survive a re-sync');

    // ── a legacy note from the Python era: CRLF endings and an embed-style cover ──
    files.delete(file.path);
    const legacyPath = 'Library/Shelves/Movies/The Matrix (1999).md';
    files.set(legacyPath, {
        file: new TFile(legacyPath),
        content: [
            '---', 'id: 603', 'title: The Matrix', 'titleUA: Матриця',
            'cover: "![[tt0133093.jpg]]"', 'views: 7', 'rating: 10', '---',
            'Старий текст під властивостями.', '',
        ].join('\r\n'),
    });

    await plugin.syncOne('movie', 603);
    const legacy = files.get(legacyPath).content;

    assert.match(legacy, /views: 7/, 'user fields survive the migration');
    assert.match(legacy, /rating: 10/);
    assert.match(legacy, /Старий текст під властивостями\./, 'body untouched');
    assert.match(legacy, /cover: "tt0133093\.jpg"/, 'embed cover is migrated to a bare filename');
    assert.ok(!/[^\r]\n/.test(legacy), 'CRLF endings are preserved, not mixed with LF');

    // ── errors surface instead of throwing ──
    const missing = await plugin.importTitle('movie', 999999);
    assert.equal(missing, null, 'a failed import returns null');
    assert.match(notices[notices.length - 1].msg, /404/);

    console.log('✓ smoke test passed');
})().catch(e => {
    console.error('✗ smoke test failed\n', e);
    process.exit(1);
});
