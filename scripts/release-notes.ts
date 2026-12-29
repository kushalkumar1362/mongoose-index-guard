import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The tag, package.json and CHANGELOG.md must have the same version.
 * Returns the notes of this version, for the GitHub release.
 */
export function releaseNotes(tag: string, version: string, changelog: string): string {
  const expectedTag = `v${version}`;
  if (tag !== expectedTag) {
    throw new Error(`Tag ${tag} does not match version ${version} in package.json.`);
  }

  // "0.3.0 - 2026-12-28" is the heading of the newest version. "0.3.0-rc.1" is another version than "0.3.0".
  const [, newest = ''] = changelog.split(/^## /m);
  const [heading = '', ...lines] = newest.split(/\r?\n/);
  const [newestVersion] = heading.split(' - ');
  if (newestVersion !== version) {
    throw new Error(`CHANGELOG.md starts with ${newestVersion}, not ${version}.`);
  }

  if (!/ - \d{4}-\d{2}-\d{2}$/.test(heading)) {
    throw new Error(`CHANGELOG.md has no date for ${version}.`);
  }

  const notes = lines.join('\n').trim();
  if (notes === '') {
    throw new Error(`CHANGELOG.md has no notes for ${version}.`);
  }
  return notes;
}

// Only when this file is started as a script: node scripts/release-notes.ts v0.3.0
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  console.log(releaseNotes(process.argv[2] ?? '', version, readFileSync('CHANGELOG.md', 'utf8')));
}
