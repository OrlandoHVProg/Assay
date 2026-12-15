import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Zero-width and bidirectional-control characters are invisible in an editor: written literally inside
// a sanitising pattern they can be lost on save without anyone noticing. Source must use \u escapes.
const INVISIBLE = /[​-‏‪-‮⁠-⁩﻿]/;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'vendor' ? [] : sourceFiles(path);
    return /\.(ts|js|mjs|html|css)$/.test(entry.name) ? [path] : [];
  });
}

test('el código fuente no contiene caracteres invisibles ni de control bidireccional escritos literalmente', () => {
  const files = [...sourceFiles(join(ROOT, 'src')), ...sourceFiles(join(ROOT, 'public')), ...sourceFiles(join(ROOT, 'scripts'))];
  assert.ok(files.length > 20, 'se esperaba recorrer src/, public/ y scripts/');
  const found: string[] = [];
  for (const file of files) {
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      const match = INVISIBLE.exec(line);
      if (match) found.push(`${relative(ROOT, file)}:${index + 1} U+${match[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`);
    });
  }
  assert.deepEqual(found, []);
});
