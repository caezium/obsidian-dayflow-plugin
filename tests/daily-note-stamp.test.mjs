import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import moment from 'moment';

globalThis.window = { moment };

const { outputFiles: [bundle] } = await build({
  entryPoints: ['src/exporters/daily-note-stamp.ts'],
  plugins: [{
    name: 'mock-obsidian',
    setup(builder) {
      builder.onResolve({ filter: /^obsidian$/ }, () => ({ path: 'obsidian', namespace: 'mock' }));
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
        contents: 'export const moment = globalThis.window.moment;',
      }));
    },
  }],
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

function noteVault(...paths) {
  const notes = new Map(paths.map((path) => [path, { path, text: 'Handwritten\n' }]));
  return {
    getFileByPath: (path) => notes.get(path) ?? null,
    text: (path) => notes.get(path).text,
    async process(file, update) {
      assert.equal(notes.get(file.path), file);
      file.text = update(file.text);
    },
  };
}

const core = {
  internalPlugins: { plugins: { 'daily-notes': { instance: { options: { folder: 'Core', format: 'YYYY-MM-DD' } } } } },
};
const withPeriodic = (plugin) => ({
  ...core, plugins: { getPlugin: (id) => id === 'periodic-notes' ? plugin : null },
});
const stampWith = (app, vault) => stampDailyNote(app, vault, day, 'Dayflow/timeline', 60, 25);

test('legacy Periodic Notes takes precedence and renders nested Moment formats', async () => {
  const target = 'Journal/2026/08 Dec.md';
  const coreNote = `Core/${day}.md`;
  const vault = noteVault(target, coreNote, `${day}.md`);
  const app = withPeriodic({ settings: { daily: { enabled: true, folder: 'Journal/', format: 'YYYY/DD MMM' } } });
  assert.equal(await stampWith(app, vault), target);
  assert.ok(vault.text(target).includes(begin));
  assert.equal(vault.text(coreNote), 'Handwritten\n');
  assert.equal(vault.text(`${day}.md`), 'Handwritten\n');
});

test('if the enabled legacy note is missing, does not stamp the core or root lookalike', async () => {
  const vault = noteVault(`Core/${day}.md`, `${day}.md`);
  const app = withPeriodic({ settings: { daily: { enabled: true, folder: 'Journal', format: '' } } });
  assert.equal(await stampWith(app, vault), null);
  assert.equal(vault.text(`Core/${day}.md`), 'Handwritten\n');
  assert.equal(vault.text(`${day}.md`), 'Handwritten\n');
});

test('beta resolves only the existing note in the selected calendar', async () => {
  const names = ['Personal', 'Work'].map((folder) => `${folder}/${day}.md`);
  const vault = noteVault(...names, `Core/${day}.md`, `${day}.md`);
  let selected = 1;
  const app = withPeriodic({
    calendarSetManager: { getActiveConfig(kind) { assert.equal(kind, 'day'); return { enabled: true }; } },
    getPeriodicNote(kind, date) {
      assert.equal(kind, 'day');
      assert.equal(date.format('YYYY-MM-DD'), day);
      return vault.getFileByPath(names[selected]);
    },
  });
  assert.equal(await stampWith(app, vault), names[1]);
  assert.equal(vault.text(names[0]), 'Handwritten\n');
  assert.ok(vault.text(names[1]).includes(begin));
  selected = 0;
  assert.equal(await stampWith(app, vault), names[0]);
  selected = 2;
  assert.equal(await stampWith(app, vault), null);
  assert.equal(vault.text(`Core/${day}.md`), 'Handwritten\n');
  assert.equal(vault.text(`${day}.md`), 'Handwritten\n');
});

test('uses core Daily Notes if Periodic Notes daily support is disabled', async () => {
  const target = `Core/${day}.md`;
  for (const plugin of [
    { settings: { daily: { enabled: false, folder: 'Journal' } } },
    { calendarSetManager: { getActiveConfig: () => ({ enabled: false }) } },
  ]) {
    const vault = noteVault(target);
    assert.equal(await stampWith(withPeriodic(plugin), vault), target);
    assert.ok(vault.text(target).includes(begin));
  }
});

test('an unready beta calendar does not fall back to a lookalike', async () => {
  const target = `Core/${day}.md`;
  const vault = noteVault(target);
  const app = withPeriodic({
    calendarSetManager: { getActiveConfig() { throw new Error('No active calendar set found'); } },
  });
  assert.equal(await stampWith(app, vault), null);
  assert.equal(vault.text(target), 'Handwritten\n');
});
