# TMDB Shelf

**English** · [Українською](README.uk.md)

An [Obsidian](https://obsidian.md) plugin: search [TMDB](https://www.themoviedb.org/)
for films and TV shows and turn them into notes with posters, using your own
template — no terminal involved.

The notes are built for **Obsidian Bases**: every field a base filters or sorts on
is a flat property, and `cover` holds a poster filename, so cards show artwork.

> **Note on language.** The plugin's interface is currently mostly Ukrainian —
> only part of it goes through the translation layer. The notes it produces are
> fully yours (templates are editable), but the settings tab and dialogs are not
> translated yet. See [Localization](#localization).

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/search.png" alt="Search dialog with posters in the results" width="400">
  <img src="docs/screenshots/base-cards.png" alt="The shelf as an Obsidian base: cards with cover art" width="400">
  <img src="docs/screenshots/note.png" alt="A generated film note with properties and a description" width="330">
  <img src="docs/screenshots/settings.png" alt="Plugin settings" width="330">
</p>

---

## Built for Obsidian Bases

This plugin was written for bases rather than "just to create a note". A film
shelf *is* a base over a folder; the plugin's job is to fill it.

What that means in practice:

- **Anything you filter or sort by is a property.** `id`, `title`, `titleUA`,
  `year`, `release_date`, `runtime`, `cover`, `views`, `status`, `rating` are
  flat frontmatter fields a base reads directly. Genres, directors and cast stay
  in the note body as `[[links]]`, because they belong in the graph, not in a
  column.
- **`cover` is a filename, not an `![[embed]]`.** A card view points at a
  property with `image: note.cover` and expects a path. It cannot render
  `![[tt0133093.jpg]]` — the cards come out blank. So the default template writes
  `cover: "tt0133093.jpg"`.
- **Posters are named after the IMDb id, not the title.** Renaming a note never
  breaks its cover art.
- **Your own fields are never overwritten.** Edit `views`, `rating` and `status`
  straight from the base; re-importing refreshes the TMDB metadata and leaves
  them alone. The protected list is configurable.

Ready-made examples live in [`examples/`](examples): [`Movies.base`](examples/Movies.base)
(cards grouped by year, a "to watch" view, and a table) and
[`Shows.base`](examples/Shows.base) (grouped by `status`). Copy them into your
vault and change the folder in the filter if yours differs.

## Features

- **One search for both media types.** The field searches films and shows
  together (`/search/multi`); you can narrow it down by type. Results with
  posters update as you type — pick with the mouse, or arrow keys and Enter.
- **Re-importing never duplicates.** A note is located by its TMDB id, even if
  you renamed it, and updated rather than overwritten. Whatever you wrote below
  the properties stays put.
- **Templates.** The note format and the filename are editable text with
  placeholders (`{{title_en}}`, `{{genres_en}}`, `{{cast}}`, …), not a string
  baked into the code.
- **Posters** are stored under a stable name. When TMDB has no ready-made
  600×900 derivative, the original is fetched and resized locally.
- **Your token** lives in the plugin settings. Both a classic v3 API key and a v4
  Read Access Token are accepted.
- Works on desktop and mobile — requests go through `requestUrl`, so no CORS.

## Installation

### From a release

1. Download `main.js`, `manifest.json` and `styles.css` from the
   [latest release](../../releases/latest).
2. Put them in `<your vault>/.obsidian/plugins/tmdb-shelf/` (create the folder if
   it isn't there).
3. **Settings → Community plugins** → enable *TMDB Shelf*.

### With BRAT — auto-updating

If you have [BRAT](https://github.com/TfTHacker/obsidian42-brat) installed, the
plugin will keep itself up to date: **Add beta plugin**, then paste
`oldseptum/tmdb-shelf`.

### From source

```bash
git clone https://github.com/oldseptum/tmdb-shelf && cd tmdb-shelf
npm install && npm run build
cp main.js manifest.json styles.css "/path/to/vault/.obsidian/plugins/tmdb-shelf/"
```

---

Then open **Settings → TMDB Shelf**, paste your API key and hit the check button.
A key is free: themoviedb.org → Settings → API.

## Commands

| Command | What it does |
|---|---|
| Search TMDB | Searches films and shows together |
| Add movie | Films only, with a year filter |
| Add TV show | Shows only |
| Refresh note from TMDB | Reloads the active note's metadata using its `id` |
| Sync library | Refreshes every note in the library folders |

The default folders are `Library/Shelves/Movies` and `Library/Shelves/Shows` for
notes, `Assets/Library/Movies` and `Assets/Library/Shows` for posters. All of them
are configurable, with autocompletion over your existing folders.

## Library sync

**Settings → TMDB Shelf → Sync library** walks every note in the library folders
and refreshes it from TMDB. It exists mainly to backfill a library that was built
some other way: filling in missing metadata and fetching posters that aren't
there.

Before it starts you get a dialog with the counts — how many films and shows are
queued, how many will be skipped, how many notes have no id, and roughly how many
TMDB requests it will take. Not a single request is made until you confirm. While
it runs you see progress and the current title, and you can stop it; stopping
doesn't roll back what was already updated, it just ends the queue.

**Repeat runs do almost nothing.** The plugin keeps a ledger of synced TMDB ids in
its own `data.json` — not in the notes, since a stray `synced:` property would
clutter the column list of every base. A note is queued again only when it is
missing from the ledger **or** the poster file its `cover` points at is gone. The
ledger is keyed by TMDB id, so renaming or moving a note costs nothing.

For scale: on a library of 1532 titles the first run is roughly 3000 requests and
the second is 30, because all that's left in the queue is what genuinely lacks a
poster.

The "update even already-synced" toggle ignores the ledger and refetches
everything. "Forget sync state" clears the ledger without touching any notes.

Sync uses the same merge as a normal import: your `views`, `rating`, `status` and
the text under the properties are left alone. A failure on one title (deleted
from TMDB, a wrong `id` in the note) doesn't stop the run — those notes are listed
in the report at the end.

## Templates

The default film template:

```markdown
---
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
```

The headings ship in Ukrainian because the plugin grew out of the author's own
library — every line of this is editable in the settings, headings included, and
so is the filename pattern.

Around 30 placeholders are available, from `{{tagline}}` and `{{rating_tmdb}}` to
`{{seasons}}` and `{{countries}}`. The full annotated list unfolds inside the
settings tab. List values (genres, cast, directors) also come in a non-linking
form — add the `_plain` suffix, e.g. `{{cast_plain}}`.

## Localization

Honest status: the interface is mostly Ukrainian. Of roughly 150 user-facing
strings only about 35 go through the translation layer, and the settings tab and
the sync dialogs are not among them. The machinery is in place — `t()` and an
English dictionary in [`src/core.js`](src/core.js) — so finishing this is
mechanical rather than architectural work, and PRs are very welcome.

What is already language-independent: the notes themselves. TMDB is queried in
whatever locale you set ("Data language" in the settings), and the templates are
yours to write in any language.

One deliberate exception — person names are always taken from the English
response. Asking TMDB for `uk-UA` translates those too ("Браян Кренстон"), which
would break `[[wikilinks]]` against an existing library. Overviews and localized
titles still come back in your chosen language.

## Development

```bash
npm run dev    # rebuilds on changes under src/
npm test       # build + unit tests + end-to-end test
```

`npm test` runs three things: the build, unit tests over the pure logic
(`scripts/test.mjs` — placeholders, YAML escaping, frontmatter merging), and a
smoke test (`scripts/smoke.cjs`) that executes the built bundle against a stubbed
`obsidian` and an in-memory vault. The whole import cycle is therefore verifiable
without launching Obsidian.

`core.js` and `template.js` deliberately import nothing from `obsidian`, so all
the content logic is testable as ordinary Node code.

The difference between a film and a show is described as data in the `MEDIA`
table ([`src/core.js`](src/core.js)): which endpoints, which JSON keys, where the
authors come from. Adding a third type (anime as its own shelf, say) is a new row
in that table, not a branch in the code.

Release process: [`docs/RELEASING.md`](docs/RELEASING.md) (in Ukrainian).

## Notes

This product uses the TMDB API but is not endorsed or certified by TMDB.

## License

[MIT](LICENSE)
