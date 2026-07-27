// ─── Plugin ──────────────────────────────────────────────────────────────────

import * as obsidian from 'obsidian';
import { MEDIA, MEDIA_TYPES, SEARCH_ICON, applyConfig, mergeSettings, normalizePath, t, todayISO } from './core.js';
import { posterNotice, savePoster, saveNote } from './note.js';
import { SearchModal } from './search-modal.js';
import { SettingTab } from './settings-tab.js';
import { markSynced, summarize } from './sync.js';
import { SyncModal } from './sync-ui.js';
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
            id: 'sync-library', name: 'Синхронізувати бібліотеку',
            callback: () => this.openSync(),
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

    openSync() {
        if (!this.settings.apiKey.trim()) {
            new obsidian.Notice(`${t('Не вказано API-ключ TMDB')} — Settings → TMDB Shelf`);
            return;
        }
        new SyncModal(this.app, this).open();
    }

    // Persist the ledger once at the end of a run rather than after every title — a few
    // hundred writes to data.json would be the slowest part of the sync.
    async finishSync(report) {
        if (report.updated) this.settings.lastSyncAt = todayISO();
        await this.saveSettings();
        new obsidian.Notice(`Синхронізація: ${summarize(report)}`, 6000);
    }

    // Forget what has been synced, so the next run re-fetches everything.
    async resetSyncState() {
        this.settings.syncState = {};
        this.settings.lastSyncAt = '';
        await this.saveSettings();
    }

    // Fetch → render → write → poster, for exactly one title. No UI of its own, so both
    // the interactive import and the batch sync can drive it. Throws on a real failure;
    // a poster problem is reported in the result rather than losing a written note.
    async syncOne(type, id) {
        const { loc, en } = await details(this.settings.apiKey, type, id, this.settings.language);
        const written = await saveNote(this.app, this.settings, type, loc, en);

        let poster = 'skipped';
        try {
            poster = await savePoster(this.app, this.settings, type, written.fields);
        } catch {
            poster = 'failed';
        }

        markSynced(this.settings, type, id);
        return { ...written, poster };
    }

    // The interactive path: the same work, wrapped in notices. Both the search modal and
    // the refresh command land here, and it is identical for movies and shows.
    async importTitle(type, id) {
        const notice = new obsidian.Notice(t('Завантаження…'), 0);

        let result;
        try {
            result = await this.syncOne(type, id);
        } catch (e) {
            notice.hide();
            new obsidian.Notice(e instanceof TmdbError ? e.message : `${t('Помилка')}: ${e.message}`, 8000);
            return null;
        }
        await this.saveSettings();

        const { file, created, poster } = result;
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
