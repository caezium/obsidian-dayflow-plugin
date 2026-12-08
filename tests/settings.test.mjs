import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles: [bundle] } = await build({
  entryPoints: ['src/settings.ts'],
  plugins: [{
    name: 'mock-obsidian',
    setup(builder) {
      builder.onResolve({ filter: /^obsidian$/ }, () => ({ path: 'obsidian', namespace: 'mock' }));
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
        contents: `
          export const normalizePath = (path) => path;
          export class Notice {}
          export class PluginSettingTab {
            containerEl = { rows: [], empty() { this.rows.length = 0; } };
          }
          export class Setting {
            controls = [];
            constructor(container) { container.rows.push(this); }
            setName(name) { this.name = name; return this; }
            setDesc(desc) { this.desc = desc; return this; }
            setHeading() { this.heading = true; return this; }
            add(kind, setup) {
              const control = {
                kind,
                setValue(value) { this.value = value; return this; },
                setPlaceholder() { return this; },
                setButtonText(label) { this.label = label; return this; },
                setCta() { return this; },
                setClass() { return this; },
                addOptions(options) { this.options = options; return this; },
                onChange(change) { this.change = change; return this; },
                onClick(click) { this.click = click; return this; },
              };
              this.controls.push(control);
              setup(control);
              return this;
            }
            addButton(fn) { return this.add('button', fn); }
            addDropdown(fn) { return this.add('dropdown', fn); }
            addText(fn) { return this.add('text', fn); }
            addToggle(fn) { return this.add('toggle', fn); }
          }
        `,
      }));
    },
  }],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { DayflowSettingTab } = await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);

function fixture(mode) {
  const events = [];
  const plugin = {
    settings: { intervalMinutes: 30, syncDays: 7, cardSummaryMode: 'detailed', awEnabled: false },
    async saveSettings() { events.push('save'); },
    scheduleInterval() { events.push('schedule'); },
    runSyncNow(...args) { events.push(['sync', ...args]); },
  };
  const tab = new DayflowSettingTab({}, plugin);
  if (mode === 'legacy') {
    tab.display();
  } else {
    for (const { type, items } of tab.getSettingDefinitions()) {
      assert.equal(type, 'group');
      for (const item of items) {
        // Obsidian owns each row's name/description in the new API.
        const legacyRow = createMockSetting(tab);
        const row = new legacyRow.constructor(tab.containerEl).setName(item.name);
        item.render(row);
      }
    }
  }
  return { tab, plugin, events };
}

// Obtain the same fake Setting used by the legacy renderer.
function createMockSetting(tab) {
  if (!tab.containerEl.rows.length) {
    const scratch = new DayflowSettingTab({}, tab.plugin);
    scratch.display();
    return scratch.containerEl.rows[0];
  }
  return tab.containerEl.rows[0];
}

test('legacy and declarative paths expose the same settings and controls', () => {
  const rows = (tab) => tab.containerEl.rows.filter((row) => !row.heading)
    .map(({ name, controls }) => [name, controls.map(({ kind, label }) => [kind, label])]);
  const modern = rows(fixture('modern').tab);
  assert.equal(modern.length, 19);
  assert.deepEqual(rows(fixture('legacy').tab), modern);
});

for (const mode of ['legacy', 'modern']) {
  test(`${mode} settings validate, save, reschedule, and invoke the right sync actions`, async () => {
    const { tab, plugin, events } = fixture(mode);
    const first = (name) => tab.containerEl.rows.find((row) => row.name === name).controls[0];
    await first('Background sync interval (minutes)').change('-1');
    assert.deepEqual(events, []);
    await first('Background sync interval (minutes)').change('15');
    assert.equal(plugin.settings.intervalMinutes, 15);
    assert.deepEqual(events.splice(0), ['save', 'schedule']);

    await first('Days to sync').change('366');
    await first('Timeline card summaries').change('not-a-mode');
    assert.deepEqual(events, []);
    assert.equal(plugin.settings.syncDays, 7);
    await first('Timeline card summaries').change('both');
    await first('Enable ActivityWatch sync').change(true);
    assert.equal(plugin.settings.cardSummaryMode, 'both');
    assert.equal(plugin.settings.awEnabled, true);
    first('Run sync now').click();
    first('Rebuild notes').click();
    assert.deepEqual(events, ['save', 'save', ['sync'], ['sync', false, true]]);
  });
}
