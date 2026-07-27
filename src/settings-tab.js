// ─── Settings tab ────────────────────────────────────────────────────────────

import * as obsidian from 'obsidian';
import {
    DEFAULT_SETTINGS, DEFAULT_MOVIE_TEMPLATE, DEFAULT_TV_TEMPLATE,
    MEDIA, MEDIA_TYPES, PLACEHOLDERS, t,
} from './core.js';
import { TmdbError, search } from './tmdb.js';

const DEFAULT_TEMPLATES = { movie: DEFAULT_MOVIE_TEMPLATE, tv: DEFAULT_TV_TEMPLATE };

export class SettingTab extends obsidian.PluginSettingTab {
    constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    // Mirrors the DOM core Obsidian uses for its own grouped settings, so themes style
    // this tab without any CSS of ours.
    section(containerEl, title) {
        const group = containerEl.createEl('div', { cls: 'setting-group' });
        new obsidian.Setting(group).setName(title).setHeading();
        return group.createEl('div', { cls: 'setting-items' });
    }

    folderOptions() {
        return this.app.vault.getAllLoadedFiles()
            .filter(f => f instanceof obsidian.TFolder && f.path !== '/')
            .map(f => f.path).sort();
    }

    attachDatalist(inputEl, options) {
        if (!options.length) return;
        const dl = document.createElement('datalist');
        dl.id = 'tmdbs-dl-' + Math.random().toString(36).slice(2, 9);
        for (const o of options) {
            const opt = document.createElement('option');
            opt.value = o;
            dl.appendChild(opt);
        }
        inputEl.setAttribute('list', dl.id);
        inputEl.insertAdjacentElement('afterend', dl);
    }

    async save() { await this.plugin.saveSettings(); }

    display() {
        const { containerEl } = this;
        containerEl.empty();
        this.renderApi(containerEl);
        MEDIA_TYPES.forEach(type => this.renderType(containerEl, type));
        this.renderPosters(containerEl);
        this.renderSync(containerEl);
        this.renderFormatting(containerEl);
        this.renderPlaceholders(containerEl);
    }

    renderApi(containerEl) {
        const s = this.plugin.settings;
        const group = this.section(containerEl, 'TMDB');

        new obsidian.Setting(group)
            .setName('API-ключ')
            .setDesc('Приймається і класичний ключ v3, і Read Access Token v4. Отримати: themoviedb.org → Settings → API.')
            .addText(c => {
                c.inputEl.type = 'password';
                c.setPlaceholder('095872…').setValue(s.apiKey)
                    .onChange(async v => { s.apiKey = v.trim(); await this.save(); });
            })
            .addButton(b => b.setButtonText('Перевірити').onClick(async () => {
                b.setDisabled(true).setButtonText('Перевірка…');
                try {
                    await search(s.apiKey, 'movie', 'matrix', '', s.language);
                    new obsidian.Notice('Ключ працює');
                } catch (e) {
                    new obsidian.Notice(e instanceof TmdbError ? e.message : e.message, 8000);
                } finally {
                    b.setDisabled(false).setButtonText('Перевірити');
                }
            }));

        new obsidian.Setting(group)
            .setName('Мова даних')
            .setDesc('Якою мовою тягнути назви та описи з TMDB. Англійські назви й жанри доступні окремими плейсхолдерами.')
            .addText(c => c.setPlaceholder('uk-UA').setValue(s.language)
                .onChange(async v => { s.language = v.trim() || 'uk-UA'; await this.save(); }));

        new obsidian.Setting(group)
            .setName('Мова інтерфейсу')
            .addDropdown(d => {
                d.addOption('auto', 'Авто').addOption('uk', 'Українська').addOption('en', 'English');
                d.setValue(s.uiLanguage).onChange(async v => {
                    s.uiLanguage = v; await this.save(); this.display();
                });
            });
    }

    renderType(containerEl, type) {
        const cfg = this.plugin.settings.types[type];
        const group = this.section(containerEl, t(MEDIA[type].labelPlural));
        const folders = this.folderOptions();

        new obsidian.Setting(group)
            .setName('Тека нотаток')
            .setDesc('Шлях від кореня сховища')
            .addText(c => {
                c.setPlaceholder(DEFAULT_SETTINGS.types[type].folder).setValue(cfg.folder)
                    .onChange(async v => { cfg.folder = v.trim(); await this.save(); });
                this.attachDatalist(c.inputEl, folders);
            });

        new obsidian.Setting(group)
            .setName('Тека постерів')
            .addText(c => {
                c.setPlaceholder(DEFAULT_SETTINGS.types[type].posterFolder).setValue(cfg.posterFolder)
                    .onChange(async v => { cfg.posterFolder = v.trim(); await this.save(); });
                this.attachDatalist(c.inputEl, folders);
            });

        new obsidian.Setting(group)
            .setName('Шаблон імені файлу')
            .setDesc('Без розширення .md')
            .addText(c => c.setPlaceholder('{{title_en}} ({{year}})').setValue(cfg.filename)
                .onChange(async v => { cfg.filename = v.trim() || DEFAULT_SETTINGS.types[type].filename; await this.save(); }));

        new obsidian.Setting(group)
            .setName('Шаблон нотатки')
            .setDesc('Повний текст нотатки разом із властивостями. Список плейсхолдерів — нижче.')
            .setClass('tmdbs-template-setting')
            .addTextArea(c => {
                c.inputEl.addClass('tmdbs-template');
                c.setValue(cfg.template).onChange(async v => { cfg.template = v; await this.save(); });
            })
            .addExtraButton(b => b.setIcon('rotate-ccw').setTooltip('Повернути стандартний').onClick(async () => {
                cfg.template = DEFAULT_TEMPLATES[type];
                await this.save();
                this.display();
            }));
    }

    renderPosters(containerEl) {
        const s = this.plugin.settings;
        const group = this.section(containerEl, 'Постери');

        new obsidian.Setting(group)
            .setName('Завантажувати постери')
            .addToggle(c => c.setValue(s.downloadPosters).onChange(async v => {
                s.downloadPosters = v; await this.save(); this.display();
            }));

        if (!s.downloadPosters) return;

        new obsidian.Setting(group)
            .setName('Розмір')
            .addDropdown(d => {
                d.addOption('w600_and_h900_bestv2', '600×900 (стандарт бібліотеки)');
                ['w342', 'w500', 'w780', 'original'].forEach(x => d.addOption(x, x));
                d.setValue(s.posterSize).onChange(async v => { s.posterSize = v; await this.save(); });
            });

        new obsidian.Setting(group)
            .setName('Масштабувати, якщо потрібного розміру немає')
            .setDesc('TMDB не для всіх постерів має готовий 600×900. Тоді береться оригінал і стискається локально.')
            .addToggle(c => c.setValue(s.resizePosters).onChange(async v => { s.resizePosters = v; await this.save(); }));

        new obsidian.Setting(group)
            .setName('Ім’я файлу постера')
            .setDesc('Стабільний ідентифікатор — щоб посилання cover не ламалось при перейменуванні нотатки.')
            .addDropdown(d => {
                d.addOption('imdb', 'IMDb id (tt0133093.jpg)');
                d.addOption('tmdb', 'TMDB id (603.jpg)');
                d.addOption('title', 'Назва з роком');
                d.setValue(s.posterName).onChange(async v => { s.posterName = v; await this.save(); });
            });
    }

    renderSync(containerEl) {
        const s = this.plugin.settings;
        const group = this.section(containerEl, 'Синхронізація');

        new obsidian.Setting(group)
            .setName('Властивість з TMDB id')
            .setDesc('За нею плагін знаходить уже імпортовану нотатку — навіть якщо ви її перейменували.')
            .addText(c => c.setPlaceholder('id').setValue(s.idField)
                .onChange(async v => { s.idField = v.trim() || 'id'; await this.save(); }));

        new obsidian.Setting(group)
            .setName('Не перезаписувати властивості')
            .setDesc('Через кому. Ці поля лишаються вашими при повторному імпорті — решта оновлюється з TMDB.')
            .addText(c => c.setPlaceholder('views, rating, status')
                .setValue(s.preserveKeys.join(', '))
                .onChange(async v => {
                    s.preserveKeys = v.split(',').map(x => x.trim()).filter(Boolean);
                    await this.save();
                }));

        new obsidian.Setting(group)
            .setName('Оновлювати тіло нотатки')
            .setDesc('Вимкнено: повторний імпорт чіпає лише властивості, а ваш текст під ними лишається недоторканим.')
            .addToggle(c => c.setValue(s.updateBody).onChange(async v => { s.updateBody = v; await this.save(); }));

        new obsidian.Setting(group)
            .setName('Відкривати нову нотатку')
            .addToggle(c => c.setValue(s.openAfterCreate).onChange(async v => { s.openAfterCreate = v; await this.save(); }));

        this.renderLibrarySync(group);
    }

    renderLibrarySync(group) {
        const s = this.plugin.settings;
        const known = Object.keys(s.syncState).length;

        const desc = [
            'Проходить усі нотатки в теках бібліотеки й оновлює їх із TMDB: заповнює те, чого бракує, і докачує відсутні постери.',
            known ? `Уже синхронізовано: ${known}.` : 'Ще не запускалась.',
            s.lastSyncAt ? `Востаннє: ${s.lastSyncAt}.` : '',
        ].filter(Boolean).join(' ');

        new obsidian.Setting(group)
            .setName('Синхронізувати бібліотеку')
            .setDesc(desc)
            .addButton(b => b.setButtonText('Синхронізувати').setCta().onClick(() => {
                // The modal shows the counts and asks before a single request is made.
                this.plugin.openSync();
            }));

        if (!known) return;

        new obsidian.Setting(group)
            .setName('Забути стан синхронізації')
            .setDesc('Наступний прогін перевантажить усі нотатки заново. Самі нотатки й постери не чіпаються.')
            .addButton(b => b.setButtonText('Скинути').setWarning().onClick(async () => {
                await this.plugin.resetSyncState();
                new obsidian.Notice('Стан синхронізації очищено');
                this.display();
            }));
    }

    renderFormatting(containerEl) {
        const s = this.plugin.settings;
        const group = this.section(containerEl, 'Оформлення');

        new obsidian.Setting(group)
            .setName('Кількість акторів')
            .addText(c => {
                c.inputEl.type = 'number';
                c.setValue(String(s.castLimit)).onChange(async v => {
                    s.castLimit = Math.max(0, Number(v) || 0); await this.save();
                });
            });

        new obsidian.Setting(group)
            .setName('Жанри як [[посилання]]')
            .addToggle(c => c.setValue(s.wikilinkGenres).onChange(async v => { s.wikilinkGenres = v; await this.save(); }));

        new obsidian.Setting(group)
            .setName('Людей як [[посилання]]')
            .setDesc('Режисери, автори, актори')
            .addToggle(c => c.setValue(s.wikilinkPeople).onChange(async v => { s.wikilinkPeople = v; await this.save(); }));
    }

    renderPlaceholders(containerEl) {
        const group = this.section(containerEl, 'Плейсхолдери');
        const details = group.createEl('details', { cls: 'tmdbs-ph' });
        details.createEl('summary', { text: `Показати всі (${PLACEHOLDERS.length})` });
        const table = details.createEl('table', { cls: 'tmdbs-ph-table' });
        for (const [key, desc] of PLACEHOLDERS) {
            const tr = table.createEl('tr');
            tr.createEl('td').createEl('code', { text: `{{${key}}}` });
            tr.createEl('td', { text: desc });
        }
        group.createEl('p', {
            cls: 'setting-item-description',
            text: 'Списки (жанри, актори, режисери) мають також варіант без посилань — додайте _plain, напр. {{cast_plain}}.',
        });
    }
}
