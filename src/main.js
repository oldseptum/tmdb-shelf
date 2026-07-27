// ─── Plugin ──────────────────────────────────────────────────────────────────

import * as obsidian from 'obsidian';
import { MEDIA, MEDIA_TYPES, SEARCH_ICON, applyConfig, mergeSettings, normalizePath, t } from './core.js';
import { posterNotice, savePoster, saveNote } from './note.js';
import { SearchModal } from './search-modal.js';
import { SettingTab } from './settings-tab.js';
import { TmdbError, details } from './tmdb.js';

export default class TmdbShelfPlugin extends obsidian.Plugin {
    async onload() {
        await this.loadSettings();

        this.addRibbonIcon(SEARCH_ICON, t('Пошук у TMDB'), () => this.openSearch('multi'));

        this.addCommand({
            id: 'search', name: t('Пошук у TMDB'),
            callback: () => this.openSearch('multi'),
        });
        this.addCommand({
            id: 'add-movie', name: t('Додати фільм'),
            callback: () => this.openSearch('movie'),
        });
        this.addCommand({
            id: 'add-tv', name: t('Додати серіал'),
            callback: () => this.openSearch('tv'),
        });
        this.addCommand({
            id: 'refresh-note', name: t('Оновити нотатку з TMDB'),
            checkCallback: checking => {
                const file = this.app.workspace.getActiveFile();
                if (!file || file.extension !== 'md') return false;
                if (!checking) this.refreshActiveNote(file);
                return true;
            },
        });

        this.addSettingTab(new SettingTab(this.app, this));
    }

    async loadSettings() {
        this.settings = mergeSettings(await this.loadData());
        applyConfig(this.settings);
    }

    async saveSettings() {
        await this.saveData(this.settings);
        applyConfig(this.settings);
    }

    openSearch(type) {
        if (!this.settings.apiKey.trim()) {
            new obsidian.Notice(`${t('Не вказано API-ключ TMDB')} — Settings → TMDB Shelf`);
            return;
        }
        new SearchModal(this.app, this, type).open();
    }

    // The single import path: fetch → render → write → poster. Both the search modal
    // and the refresh command land here, and it is identical for movies and shows.
    //
    // Only the fetch-and-write phase can fail the import. Once the note is on disk the
    // result is a success, so the poster and the UI follow-ups get their own guards —
    // otherwise a hiccup in either would report "Помилка" for a note that exists.
    async importTitle(type, id) {
        const notice = new obsidian.Notice(t('Завантаження…'), 0);

        let written;
        try {
            const { loc, en } = await details(this.settings.apiKey, type, id, this.settings.language);
            written = await saveNote(this.app, this.settings, type, loc, en);
        } catch (e) {
            notice.hide();
            new obsidian.Notice(e instanceof TmdbError ? e.message : `${t('Помилка')}: ${e.message}`, 8000);
            return null;
        }

        const { file, created, fields } = written;
        let poster = 'skipped';
        try {
            poster = await savePoster(this.app, this.settings, type, fields);
        } catch {
            poster = 'failed';
        }

        const extra = posterNotice(poster);
        notice.setMessage(`${created ? t('Створено') : t('Оновлено')}: ${file.basename}${extra ? ` · ${extra}` : ''}`);
        window.setTimeout(() => notice.hide(), 4000);

        if (created && this.settings.openAfterCreate) {
            try {
                await this.app.workspace.getLeaf(false).openFile(file);
            } catch { /* the note is written; failing to focus it is not an error */ }
        }
        return file;
    }

    // Re-sync the note in front of the user from its stored TMDB id.
    async refreshActiveNote(file) {
        const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
        const id = fm && fm[this.settings.idField];
        if (!id) {
            new obsidian.Notice(`${t('У нотатці немає TMDB id')} ("${this.settings.idField}")`);
            return;
        }
        const type = this.detectType(file, fm);
        if (!type) {
            new obsidian.Notice('Не вдалося визначити тип: перевірте теки у налаштуваннях');
            return;
        }
        await this.importTitle(type, id);
    }

    // Which folder the note lives in is the reliable signal, since the existing note
    // format doesn't record the media type. A `type:` property, if present, wins.
    detectType(file, frontmatter) {
        const declared = frontmatter && frontmatter.type;
        if (declared && MEDIA[declared]) return declared;

        let best = null;
        for (const type of MEDIA_TYPES) {
            const folder = normalizePath(this.settings.types[type].folder);
            if (!folder || !file.path.startsWith(folder + '/')) continue;
            // Deepest matching folder wins, so nested configs don't collide.
            if (!best || folder.length > best.folder.length) best = { type, folder };
        }
        return best ? best.type : null;
    }
}
