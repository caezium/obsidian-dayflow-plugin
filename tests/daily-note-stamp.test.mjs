import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles: [bundle] } = await build({
  entryPoints: ['src/exporters/daily-note-stamp.ts'],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { stampDailyNote } = await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);
const day = '2026-12-08';
const begin = '<!-- dayflow-stamp:begin -->';
const end = '<!-- dayflow-stamp:end -->';

function fakeVault(initial, editWhileWaiting, found = true) {
  const file = { path: `${day}.md` };
  let content = initial;
  let reads = 0;
  return {
    getFileByPath: (path) => found && path === file.path ? file : null,
    getAbstractFileByPath: () => file,
    async read() {
      if (reads++ === 0) return content;
      content = editWhileWaiting?.(content) ?? content;
      return content;
    },
    async modify(_file, next) { content = next; },
    async process(target, update) {
      assert.equal(target, file);
      content = editWhileWaiting?.(content) ?? content;
      content = update(content);
      return content;
    },
    content: () => content,
  };
}

const stamp = (vault, minutes = 60) => stampDailyNote({}, vault, day, 'Dayflow/timeline', minutes, 25);

test('appends to the current saved note without trimming handwritten content', async () => {
  const vault = fakeVault('First line  \r\n', (text) => text + 'Just saved  \r\n');
  assert.equal(await stamp(vault), `${day}.md`);
  assert.ok(vault.content().startsWith('First line  \r\nJust saved  \r\n\r\n' + begin + '\r\n'));
  assert.ok(vault.content().endsWith(end + '\r\n'));
});

test('replaces only the stamp, keeps concurrent trailing edits, and is idempotent', async () => {
  const first = fakeVault('Heading\n\n');
  await stamp(first);
  const vault = fakeVault(first.content(), (text) =>
    text.endsWith('Handwritten $&  \n') ? text : text + 'Handwritten $&  \n');
  await stamp(vault, 120);
  const updated = vault.content();
  assert.ok(updated.startsWith('Heading\n\n' + begin));
  assert.ok(updated.includes('**2.0h**'));
  assert.ok(updated.endsWith(end + '\nHandwritten $&  \n'));
  await stamp(vault, 120);
  assert.equal(vault.content(), updated);
});

test('leaves ambiguous or incomplete markers and the surrounding prose alone', async () => {
  for (const text of [`${begin}\nHandwritten\n`, `${begin}\n${begin}\nHandwritten\n${end}`]) {
    const vault = fakeVault(text);
    await stamp(vault);
    assert.equal(vault.content(), text);
  }
});

test('does not create a missing daily note', async () => {
  const vault = fakeVault('', undefined, false);
  assert.equal(await stamp(vault), null);
  assert.equal(vault.content(), '');
});
