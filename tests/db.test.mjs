import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { build } from 'esbuild';

test('reads a disposable Dayflow SQLite database without writing back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dayflow-db-test-'));
  try {
    const bundle = join(dir, 'db.cjs');
    await build({
      entryPoints: ['src/db.ts'],
      bundle: true,
      platform: 'node',
      outfile: bundle,
      loader: { '.wasm': 'binary' },
    });
    const { initSql, openReadOnly, queryAll } = createRequire(import.meta.url)(bundle);
    const SQL = await initSql();
    const path = join(dir, 'chunks.sqlite');
    const source = new SQL.Database();
    try {
      source.run('CREATE TABLE timeline_cards (id INTEGER, title TEXT)');
      source.run('INSERT INTO timeline_cards VALUES (?, ?)', [1, 'Writing']);
      await writeFile(path, source.export());
    } finally {
      source.close();
    }

    const before = await readFile(path);
    const { db, tables } = await openReadOnly(path);
    try {
      assert.deepEqual([...tables], ['timeline_cards']);
      assert.deepEqual(queryAll(db, 'SELECT title FROM timeline_cards WHERE id = ?', [1]), [
        { title: 'Writing' },
      ]);
      db.run('DELETE FROM timeline_cards');
    } finally {
      db.close();
    }
    assert.deepEqual(await readFile(path), before);
    await assert.rejects(openReadOnly(join(dir, 'missing.sqlite')), { code: 'DB_NOT_FOUND' });

    const wrongSchema = new SQL.Database();
    try {
      wrongSchema.run('CREATE TABLE something_else (id INTEGER)');
      const wrongPath = join(dir, 'wrong.sqlite');
      await writeFile(wrongPath, wrongSchema.export());
      await assert.rejects(openReadOnly(wrongPath), /no such table: timeline_cards/);
    } finally {
      wrongSchema.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
