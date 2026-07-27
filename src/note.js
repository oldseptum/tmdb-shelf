// ─── Writing notes and posters into the vault ────────────────────────────────

import * as obsidian from 'obsidian';
import { joinPath, normalizePath, t } from './core.js';
import { fetchPoster } from './tmdb.js';
import { buildFields, mergeFrontmatter, render, renderFilename, splitFrontmatter } from './template.js';

async function ensureFolder(vault, path) {
    const clean = normalizePath(path);
    if (!clean) return;
    if (vault.getAbstractFileByPath(clean)) return;
    try {
        await vault.createFolder(clean);
    } catch (e) {
        // A parallel create (poster + note at once) can lose the race; only a genuine
        // failure — a file sitting where the folder should be — is worth reporting.
        if (!vault.getAbstractFileByPath(clean)) throw e;
    }
}

// Look up an already-imported title by its TMDB id rather than by filename, so a note
// the user has since renamed is still recognised and updated instead of duplicated.
// This is the check the Python scripts never had: they silently overwrote.
export function findExistingNote(app, folder, idField, tmdbId) {
    const prefix = normalizePath(folder);
    const wanted = String(tmdbId);
    for (const file of app.vault.getMarkdownFiles()) {
        if (prefix && !file.path.startsWith(prefix + '/')) continue;
        const fm = app.metadataCache.getFileCache(file)?.frontmatter;
        if (fm && String(fm[idField]) === wanted) return file;
    }
    return null;
}

// Create the note, or fold fresh metadata into the one that already exists.
// Returns { file, created }.
export async function saveNote(app, settings, type, loc, en) {
    const cfg = settings.types[type];
    const fields = buildFields(type, loc, en, settings);
    const rendered = render(cfg.template, fields);

    await ensureFolder(app.vault, cfg.folder);

    const existing = findExistingNote(app, cfg.folder, settings.idField, fields.tmdb_id);
    if (existing) {
        await updateNote(app, settings, existing, rendered);
        return { file: existing, created: false, fields };
    }

    const targetPath = joinPath(cfg.folder, renderFilename(cfg.filename, fields));
    const clash = app.vault.getAbstractFileByPath(targetPath);
    if (clash instanceof obsidian.TFile) {
        // Same name, different id — a remake, or two titles that render identically.
        // Merge into it rather than clobbering whatever is already there.
        await updateNote(app, settings, clash, rendered);
        return { file: clash, created: false, fields };
    }

    const file = await app.vault.create(targetPath, rendered);
    return { file, created: true, fields };
}

// Vault.process rather than read + modify: it hands the callback the file's current
// contents and writes the return value in one atomic step, so an edit landing between
// our read and our write can't be silently discarded.
async function updateNote(app, settings, file, rendered) {
    const newParts = splitFrontmatter(rendered);

    await app.vault.process(file, oldContent => {
        const oldParts = splitFrontmatter(oldContent);

        const frontmatter = (oldParts.frontmatter !== null && newParts.frontmatter !== null)
            ? mergeFrontmatter(oldParts.frontmatter, newParts.frontmatter, settings.preserveKeys)
            : (newParts.frontmatter ?? oldParts.frontmatter);

        // The body is where personal notes accumulate, so by default only the metadata is
        // refreshed. Turn on "оновлювати тіло нотатки" to re-render it from the template.
        const body = settings.updateBody ? newParts.body : oldParts.body;
        const lf = s => String(s).replace(/\r\n/g, '\n');
        let content = frontmatter !== null && frontmatter !== undefined
            ? `---\n${lf(frontmatter)}\n---\n${lf(body)}`
            : lf(body);

        // Notes written on Windows (or by the Python scripts there) use CRLF. The template
        // and the merge both work in LF, so without this a re-sync would leave the file with
        // LF properties above a CRLF body — harmless to Obsidian, but it turns a metadata
        // refresh into a whole-file diff for anyone versioning their vault.
        if (/\r\n/.test(oldContent)) content = content.replace(/\n/g, '\r\n');
        return content;
    });
}

// Returns 'saved' | 'exists' | 'skipped' | 'failed' — the caller turns that into a
// Notice. Posters are content-addressed by id, so an existing file is never re-fetched.
export async function savePoster(app, settings, type, fields) {
    if (!settings.downloadPosters) return 'skipped';
    if (!fields.poster_path) return 'skipped';

    const cfg = settings.types[type];
    await ensureFolder(app.vault, cfg.posterFolder);
    const path = joinPath(cfg.posterFolder, fields.poster_file);
    if (app.vault.getAbstractFileByPath(path)) return 'exists';

    const bytes = await fetchPoster(fields.poster_path, settings.posterSize, settings.resizePosters);
    if (!bytes) return 'failed';

    try {
        await app.vault.createBinary(path, bytes);
    } catch {
        if (!app.vault.getAbstractFileByPath(path)) return 'failed';
    }
    return 'saved';
}

export function posterNotice(status) {
    if (status === 'saved') return t('Постер збережено');
    if (status === 'failed') return 'Не вдалося завантажити постер';
    return '';
}
