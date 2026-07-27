// ─── Library sync ────────────────────────────────────────────────────────────
//
// Walks every note already in the library folders and refreshes it from TMDB. The
// first run is the interesting one: it backfills a library built by the old scripts,
// filling in missing posters and metadata. Later runs should mostly do nothing, which
// is what the ledger is for.
//
// Planning is entirely local — no request is made until the user has seen the counts
// and confirmed.

import { MEDIA_TYPES, normalizePath, posterMissing, todayISO } from './core.js';

// Enough parallelism to make a few hundred titles quick, low enough to stay far from
// TMDB's rate limit (and requestUrl retries a 429 anyway).
const CONCURRENCY = 4;

export function syncKey(type, id) { return `${type}:${id}`; }

// Decide what a sync would do, without touching the network.
//
// `force` re-fetches everything. Otherwise a note is skipped only when it is both in
// the ledger *and* its poster is on disk — the ledger alone can lie, since posters get
// deleted or moved independently of the notes.
export function planSync(app, settings, force) {
    const plan = { queued: [], skipped: [], noId: [], byType: { movie: 0, tv: 0 } };

    for (const type of MEDIA_TYPES) {
        const folder = normalizePath(settings.types[type].folder);
        if (!folder) continue;

        for (const file of app.vault.getMarkdownFiles()) {
            if (!file.path.startsWith(folder + '/')) continue;

            const fm = app.metadataCache.getFileCache(file)?.frontmatter;
            const id = fm && fm[settings.idField];
            if (id === undefined || id === null || id === '') {
                plan.noId.push(file);
                continue;
            }

            const known = !!settings.syncState[syncKey(type, id)];
            const needsPoster = posterMissing(app, settings, type, fm.cover);
            if (!force && known && !needsPoster) {
                plan.skipped.push(file);
                continue;
            }

            plan.queued.push({ file, type, id, needsPoster });
            plan.byType[type]++;
        }
    }

    // Two detail requests per title, plus one image fetch where a poster is missing.
    plan.requestEstimate = plan.queued.length * 2 + plan.queued.filter(i => i.needsPoster).length;
    return plan;
}

// Run the plan. `syncOne(type, id)` does the actual fetch/write for one title —
// injected so this module stays free of Obsidian and TMDB imports and is testable.
//
// Returns a report; a cancelled run reports what it managed to finish.
export async function runSync(plan, syncOne, { onProgress, token } = {}) {
    const report = { updated: 0, posters: 0, failed: [], cancelled: false, total: plan.queued.length };
    let started = 0;

    const worker = async () => {
        while (started < plan.queued.length) {
            if (token && token.cancelled) return;
            const item = plan.queued[started++];

            try {
                const res = await syncOne(item.type, item.id);
                report.updated++;
                if (res && res.poster === 'saved') report.posters++;
            } catch (e) {
                // One bad title (deleted from TMDB, a typo'd id) must not stop the run.
                report.failed.push({ file: item.file, message: e.message });
            }

            if (onProgress) {
                onProgress({
                    done: report.updated + report.failed.length,
                    total: report.total,
                    name: item.file.basename,
                });
            }
        }
    };

    await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, plan.queued.length) }, worker)
    );

    report.cancelled = !!(token && token.cancelled);
    return report;
}

export function summarize(report) {
    const parts = [`оновлено ${report.updated}`];
    if (report.posters) parts.push(`постерів ${report.posters}`);
    if (report.failed.length) parts.push(`помилок ${report.failed.length}`);
    if (report.cancelled) parts.push('перервано');
    return parts.join(' · ');
}

export function markSynced(settings, type, id) {
    settings.syncState[syncKey(type, id)] = todayISO();
}
