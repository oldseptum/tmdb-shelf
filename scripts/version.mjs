// Keeps manifest.json and versions.json in step with package.json.
//
// Run automatically by `npm version <patch|minor|major>` — npm bumps package.json,
// then invokes this, then commits and tags. Obsidian reads the version from
// manifest.json and the compatibility map from versions.json, so all three have to
// agree or the release installs but never updates.

import { readFileSync, writeFileSync } from 'node:fs';

const version = process.env.npm_package_version;
if (!version) {
    console.error('npm_package_version is not set — run this through `npm version`, not directly.');
    process.exit(1);
}

const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');

const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
manifest.version = version;
writeJson('manifest.json', manifest);

// versions.json maps each plugin version to the minimum Obsidian it needs, so older
// apps keep being offered the last release they can actually run.
const versions = JSON.parse(readFileSync('versions.json', 'utf8'));
versions[version] = manifest.minAppVersion;
writeJson('versions.json', versions);

console.log(`version ${version} (min Obsidian ${manifest.minAppVersion})`);
