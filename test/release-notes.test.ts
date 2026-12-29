import { expect, test } from 'vitest';
import { releaseNotes } from '../scripts/release-notes.js';

const changelog = `# Changelog

Versions follow semantic versioning.

## 0.3.0 - 2026-12-28

- Shows the file and line of a query,
  when it is certain.
- The \`allow\` option.

## 0.2.0 - 2026-12-26

- The setup file.
`;

const notes = `- Shows the file and line of a query,
  when it is certain.
- The \`allow\` option.`;

test('returns only the notes of this version', () => {
  expect(releaseNotes('v0.3.0', '0.3.0', changelog)).toBe(notes);
});

test('works when it is the only version', () => {
  const onlyOne = '# Changelog\n\n## 0.1.0 - 2026-12-26\n\nFirst version.\n';

  expect(releaseNotes('v0.1.0', '0.1.0', onlyOne)).toBe('First version.');
});

test('works with Windows line endings', () => {
  const windows = changelog.replaceAll('\n', '\r\n');

  expect(releaseNotes('v0.3.0', '0.3.0', windows).replaceAll('\r\n', '\n')).toBe(notes);
});

test('a prerelease is another version', () => {
  const prerelease = changelog.replace('## 0.3.0 ', '## 0.3.0-rc.1 ');

  expect(() => releaseNotes('v0.3.0', '0.3.0', prerelease)).toThrow(
    'CHANGELOG.md starts with 0.3.0-rc.1, not 0.3.0.',
  );
  expect(releaseNotes('v0.3.0-rc.1', '0.3.0-rc.1', prerelease)).toBe(notes);
});

test('the tag must match package.json', () => {
  expect(() => releaseNotes('v0.3.1', '0.3.0', changelog)).toThrow(
    'Tag v0.3.1 does not match version 0.3.0 in package.json.',
  );
});

test('the newest version in the changelog must match', () => {
  const old = changelog.slice(changelog.indexOf('## 0.2.0'));

  expect(() => releaseNotes('v0.3.0', '0.3.0', old)).toThrow(
    'CHANGELOG.md starts with 0.2.0, not 0.3.0.',
  );
});

test('the version must have a date', () => {
  const unreleased = changelog.replace('0.3.0 - 2026-12-28', '0.3.0 - unreleased');

  expect(() => releaseNotes('v0.3.0', '0.3.0', unreleased)).toThrow(
    'CHANGELOG.md has no date for 0.3.0.',
  );
});

test('the version must have notes', () => {
  const empty = changelog.replace(notes, '');

  expect(() => releaseNotes('v0.3.0', '0.3.0', empty)).toThrow(
    'CHANGELOG.md has no notes for 0.3.0.',
  );
});
