// ─── Search modal ────────────────────────────────────────────────────────────
//
// One field for both media types. The Python scripts asked for a title, then a year,
// then printed a numbered list to the terminal; here the list updates as you type and
// shows the poster, which is what actually disambiguates two films with the same name.

import * as obsidian from 'obsidian';
import { MEDIA, MEDIA_TYPES, t, yearOf } from './core.js';
import { TmdbError, search, thumbUrl } from './tmdb.js';

const DEBOUNCE_MS = 350;

export class SearchModal extends obsidian.Modal {
    constructor(app, plugin, type) {
        super(app);
        this.plugin = plugin;
        this.type = type || 'multi';      // 'multi' | 'movie' | 'tv'
        this.results = [];
        this.selected = 0;
        this.timer = null;
        this.seq = 0;                     // guards against out-of-order responses
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        modalEl.addClass('tmdbs-modal');
        contentEl.empty();

        contentEl.createEl('h3', { text: t('Пошук у TMDB'), cls: 'tmdbs-title' });

        const controls = contentEl.createDiv({ cls: 'tmdbs-controls' });

        this.queryEl = controls.createEl('input', { cls: 'tmdbs-query' });
        this.queryEl.type = 'text';
        this.queryEl.placeholder = t('Назва');

        this.yearEl = controls.createEl('input', { cls: 'tmdbs-year' });
        this.yearEl.type = 'text';
        this.yearEl.inputMode = 'numeric';
        this.yearEl.placeholder = t('Рік');

        this.typeEl = controls.createEl('select', { cls: 'dropdown tmdbs-type' });
        const addOpt = (value, label) => {
            const o = this.typeEl.createEl('option', { text: label });
            o.value = value;
        };
        addOpt('multi', t('Усе'));
        MEDIA_TYPES.forEach(k => addOpt(k, t(MEDIA[k].labelPlural)));
        this.typeEl.value = this.type;

        this.statusEl = contentEl.createDiv({ cls: 'tmdbs-status' });
        this.listEl = contentEl.createDiv({ cls: 'tmdbs-results' });

        this.queryEl.addEventListener('input', () => this.schedule());
        this.yearEl.addEventListener('input', () => this.schedule());
        this.typeEl.addEventListener('change', () => {
            this.type = this.typeEl.value;
            // /search/multi ignores a year filter, so make that visible rather than
            // silently dropping what the user typed.
            this.yearEl.disabled = this.type === 'multi';
            this.run();
        });
        this.yearEl.disabled = this.type === 'multi';

        this.scope.register([], 'ArrowDown', e => { e.preventDefault(); this.move(1); });
        this.scope.register([], 'ArrowUp', e => { e.preventDefault(); this.move(-1); });
        this.scope.register([], 'Enter', e => {
            e.preventDefault();
            if (this.results.length) this.pick(this.results[this.selected]);
            else this.run();
        });

        this.setStatus(t('Почніть вводити назву'));
        this.queryEl.focus();
    }

    onClose() {
        window.clearTimeout(this.timer);
        this.contentEl.empty();
    }

    setStatus(text) {
        this.statusEl.setText(text || '');
        this.statusEl.toggleClass('is-hidden', !text);
    }

    schedule() {
        window.clearTimeout(this.timer);
        this.timer = window.setTimeout(() => this.run(), DEBOUNCE_MS);
    }

    async run() {
        const query = this.queryEl.value.trim();
        const year = this.type === 'multi' ? '' : this.yearEl.value.trim();
        if (!query) {
            this.results = [];
            this.listEl.empty();
            this.setStatus(t('Почніть вводити назву'));
            return;
        }

        const seq = ++this.seq;
        this.setStatus(t('Пошук…'));
        try {
            const results = await search(this.plugin.settings.apiKey, this.type, query, year, this.plugin.settings.language);
            if (seq !== this.seq) return;   // a newer keystroke already superseded this
            this.results = results;
            this.selected = 0;
            this.draw();
        } catch (e) {
            if (seq !== this.seq) return;
            this.results = [];
            this.listEl.empty();
            this.setStatus(e instanceof TmdbError ? e.message : `${t('Помилка')}: ${e.message}`);
        }
    }

    draw() {
        this.listEl.empty();
        if (!this.results.length) {
            this.setStatus(t('Нічого не знайдено'));
            return;
        }
        this.setStatus('');

        this.results.forEach((r, i) => {
            const row = this.listEl.createDiv({ cls: 'tmdbs-row' });
            row.toggleClass('is-selected', i === this.selected);

            const thumb = row.createDiv({ cls: 'tmdbs-thumb' });
            if (r.posterPath) {
                const img = thumb.createEl('img');
                img.src = thumbUrl(r.posterPath);
                img.alt = '';
            } else {
                obsidian.setIcon(thumb, MEDIA[r.type].icon);
            }

            const main = row.createDiv({ cls: 'tmdbs-main' });
            const head = main.createDiv({ cls: 'tmdbs-head' });
            head.createSpan({ cls: 'tmdbs-name', text: r.title });
            const year = yearOf(r.date);
            if (year) head.createSpan({ cls: 'tmdbs-year-badge', text: year });
            head.createSpan({ cls: 'tmdbs-type-badge', text: t(MEDIA[r.type].label) });
            if (r.rating) head.createSpan({ cls: 'tmdbs-rating', text: `★ ${r.rating.toFixed(1)}` });
            if (r.overview) main.createDiv({ cls: 'tmdbs-overview', text: r.overview });

            row.addEventListener('click', () => this.pick(r));
            row.addEventListener('mouseenter', () => {
                this.selected = i;
                this.listEl.findAll('.tmdbs-row').forEach((el, j) => el.toggleClass('is-selected', j === i));
            });
        });
    }

    move(delta) {
        if (!this.results.length) return;
        this.selected = (this.selected + delta + this.results.length) % this.results.length;
        const rows = this.listEl.findAll('.tmdbs-row');
        rows.forEach((el, j) => el.toggleClass('is-selected', j === this.selected));
        rows[this.selected]?.scrollIntoView({ block: 'nearest' });
    }

    pick(result) {
        this.close();
        this.plugin.importTitle(result.type, result.id);
    }
}
