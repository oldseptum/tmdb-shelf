// ─── Library sync modal ──────────────────────────────────────────────────────
//
// One modal, three states: confirm → progress → result. Keeping them in a single
// window means the run can't be started twice by accident and the summary lands where
// the user is already looking.

import * as obsidian from 'obsidian';
import { MEDIA } from './core.js';
import { planSync, runSync, summarize } from './sync.js';

export class SyncModal extends obsidian.Modal {
    constructor(app, plugin) {
        super(app);
        this.plugin = plugin;
        this.force = false;
        this.token = { cancelled: false };
        this.running = false;
    }

    onOpen() {
        this.modalEl.addClass('tmdbs-sync-modal');
        this.renderConfirm();
    }

    onClose() {
        // Closing mid-run is a cancel: the alternative is invisible work still rewriting
        // notes after the window is gone.
        this.token.cancelled = true;
        this.contentEl.empty();
    }

    // ── state 1: confirm ─────────────────────────────────────────────────────
    renderConfirm() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h3', { text: 'Синхронізація бібліотеки' });

        this.plan = planSync(this.app, this.plugin.settings, this.force);
        const p = this.plan;

        const stats = contentEl.createDiv({ cls: 'tmdbs-sync-stats' });
        const row = (label, value, muted) => {
            const r = stats.createDiv({ cls: 'tmdbs-sync-stat' });
            r.createSpan({ text: label });
            r.createSpan({ text: String(value), cls: muted ? 'tmdbs-sync-num is-muted' : 'tmdbs-sync-num' });
        };

        row(`${MEDIA.movie.labelPlural} до оновлення`, p.byType.movie);
        row(`${MEDIA.tv.labelPlural} до оновлення`, p.byType.tv);
        if (p.skipped.length) row('Пропустити (вже синхронізовано)', p.skipped.length, true);
        if (p.noId.length) row(`Без властивості "${this.plugin.settings.idField}"`, p.noId.length, true);

        new obsidian.Setting(contentEl)
            .setName('Оновити навіть уже синхронізовані')
            .setDesc('Вимкнено: беруться лише нові нотатки та ті, у яких зник файл постера.')
            .addToggle(c => c.setValue(this.force).onChange(v => { this.force = v; this.renderConfirm(); }));

        if (!p.queued.length) {
            contentEl.createEl('p', {
                cls: 'tmdbs-sync-note',
                text: p.noId.length && !p.skipped.length
                    ? 'Нічого синхронізувати: у знайдених нотатках немає TMDB id.'
                    : 'Усе вже синхронізовано — оновлювати нічого.',
            });
            new obsidian.Setting(contentEl).addButton(b => b.setButtonText('Закрити').onClick(() => this.close()));
            return;
        }

        contentEl.createEl('p', {
            cls: 'tmdbs-sync-note',
            text: `Буде виконано приблизно ${p.requestEstimate} запитів до TMDB. `
                + 'Метадані перезапишуться з TMDB; ваші поля '
                + `(${this.plugin.settings.preserveKeys.join(', ') || '—'}) і текст нотаток лишаться без змін.`,
        });

        if (p.queued.length > 200) {
            contentEl.createEl('p', {
                cls: 'tmdbs-sync-warn',
                text: 'Це велика бібліотека — операція може зайняти кілька хвилин. '
                    + 'Якщо сховище не під контролем версій чи резервною копією, зробіть її перед запуском.',
            });
        }

        new obsidian.Setting(contentEl)
            .addButton(b => b.setButtonText('Скасувати').onClick(() => this.close()))
            .addButton(b => b.setButtonText(`Синхронізувати (${p.queued.length})`).setCta()
                .onClick(() => this.start()));
    }

    // ── state 2: progress ────────────────────────────────────────────────────
    async start() {
        const { contentEl } = this;
        this.running = true;
        contentEl.empty();
        contentEl.createEl('h3', { text: 'Синхронізація…' });

        const bar = contentEl.createEl('progress', { cls: 'tmdbs-sync-bar' });
        bar.max = this.plan.queued.length;
        bar.value = 0;
        const counter = contentEl.createDiv({ cls: 'tmdbs-sync-counter', text: `0 / ${this.plan.queued.length}` });
        const current = contentEl.createDiv({ cls: 'tmdbs-sync-current' });

        new obsidian.Setting(contentEl)
            .addButton(b => b.setButtonText('Зупинити').setWarning()
                .onClick(() => { this.token.cancelled = true; b.setDisabled(true).setButtonText('Зупиняємо…'); }));

        const report = await runSync(this.plan, (type, id) => this.plugin.syncOne(type, id), {
            token: this.token,
            onProgress: ({ done, total, name }) => {
                bar.value = done;
                counter.setText(`${done} / ${total}`);
                current.setText(name);
            },
        });

        this.running = false;
        await this.plugin.finishSync(report);
        if (!this.token.cancelled || report.updated || report.failed.length) this.renderResult(report);
        else this.close();
    }

    // ── state 3: result ──────────────────────────────────────────────────────
    renderResult(report) {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h3', { text: report.cancelled ? 'Синхронізацію зупинено' : 'Синхронізацію завершено' });
        contentEl.createEl('p', { cls: 'tmdbs-sync-note', text: summarize(report) });

        if (report.failed.length) {
            const details = contentEl.createEl('details', { cls: 'tmdbs-sync-failures' });
            details.createEl('summary', { text: `Не вдалося оновити (${report.failed.length})` });
            const list = details.createEl('ul');
            for (const f of report.failed.slice(0, 50)) {
                list.createEl('li', { text: `${f.file.basename} — ${f.message}` });
            }
            if (report.failed.length > 50) {
                details.createEl('p', { cls: 'tmdbs-sync-note', text: `…та ще ${report.failed.length - 50}.` });
            }
        }

        new obsidian.Setting(contentEl).addButton(b => b.setButtonText('Закрити').setCta().onClick(() => this.close()));
    }
}
