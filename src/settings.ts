import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type { SettingDefinitionRender, SettingDefinitionGroup } from 'obsidian';
import type DayflowPlugin from './main.js';
import { DEFAULT_SETTINGS } from './types.js';
import { installBases } from './exporters/bases.js';

type SettingsRow = Omit<SettingDefinitionRender, 'render'> & { render: (setting: Setting) => void };
type SettingsGroup = Omit<SettingDefinitionGroup, 'type' | 'items'> & { type: 'group'; items: SettingsRow[] };

function row(name: string, desc: string | undefined, render: SettingsRow['render']): SettingsRow {
  return { name, desc, render };
}

function group(heading: string, items: SettingsRow[]): SettingsGroup {
  return { type: 'group', heading, items };
}

const SUMMARY_MODES = {
  detailed: 'Detailed summary only',
  summary: 'Short summary only',
  both: 'Both',
  none: 'Neither',
};

function isSummaryMode(value: string): value is keyof typeof SUMMARY_MODES {
  return Object.prototype.hasOwnProperty.call(SUMMARY_MODES, value);
}

export class DayflowSettingTab extends PluginSettingTab {
  plugin: DayflowPlugin;

  constructor(app: App, plugin: DayflowPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  // Obsidian 1.13+ indexes these rows for Settings search. Older versions
  // use display() below. Both paths share controls, validation, and handlers.
  getSettingDefinitions(): SettingsGroup[] {
    return [
      group('About Dayflow', [
        row(
          'Data access',
          'Dayflow opens the source SQLite database read-only and writes notes to this vault. ActivityWatch is off by default.',
          () => {},
        ),
      ]),
      group('Output', [
        row(
          'Output folder',
          'Where notes are written within the vault.',
          (setting) => {
            setting.addText((t) =>
              t.setValue(this.plugin.settings.outputFolder)
                .setPlaceholder(DEFAULT_SETTINGS.outputFolder)
                .onChange(async (v) => {
                  this.plugin.settings.outputFolder = v.trim() || DEFAULT_SETTINGS.outputFolder;
                  await this.plugin.saveSettings();
                })
            );
          },
        ),
        row(
          'Daily subfolder',
          undefined,
          (setting) => {
            setting.addText((t) =>
              t.setValue(this.plugin.settings.dailySubfolder)
                .setPlaceholder(DEFAULT_SETTINGS.dailySubfolder)
                .onChange(async (v) => {
                  this.plugin.settings.dailySubfolder = v.trim() || DEFAULT_SETTINGS.dailySubfolder;
                  await this.plugin.saveSettings();
                })
            );
          },
        ),
        row(
          'Weekly subfolder',
          undefined,
          (setting) => {
            setting.addText((t) =>
              t.setValue(this.plugin.settings.weeklySubfolder)
                .setPlaceholder(DEFAULT_SETTINGS.weeklySubfolder)
                .onChange(async (v) => {
                  this.plugin.settings.weeklySubfolder = v.trim() || DEFAULT_SETTINGS.weeklySubfolder;
                  await this.plugin.saveSettings();
                })
            );
          },
        ),
      ]),
      group('Sync', [
        row(
          'Days to sync',
          'How many days back each sync covers.',
          (setting) => {
            setting.addText((t) =>
              t.setValue(String(this.plugin.settings.syncDays))
                .onChange(async (v) => {
                  const n = parseInt(v, 10);
                  if (!Number.isNaN(n) && n >= 1 && n <= 365) {
                    this.plugin.settings.syncDays = n;
                    await this.plugin.saveSettings();
                  }
                })
            );
          },
        ),
        row(
          'Skip days before',
          'YYYY-MM-DD lower bound. Days before this are never synced even on --force. Leave blank for no bound.',
          (setting) => {
            setting.addText((t) =>
              t.setValue(this.plugin.settings.skipDaysBefore)
                .setPlaceholder('e.g. 2026-01-01')
                .onChange(async (v) => {
                  const s = v.trim();
                  if (s === '' || /^\d{4}-\d{2}-\d{2}$/.test(s)) {
                    this.plugin.settings.skipDaysBefore = s;
                    await this.plugin.saveSettings();
                  }
                })
            );
          },
        ),
        row(
          'Sync on Obsidian startup',
          'Run a sync ~5 seconds after the plugin loads.',
          (setting) => {
            setting.addToggle((t) =>
              t.setValue(this.plugin.settings.syncOnStartup)
                .onChange(async (v) => {
                  this.plugin.settings.syncOnStartup = v;
                  await this.plugin.saveSettings();
                })
            );
          },
        ),
        row(
          'Background sync interval (minutes)',
          'While Obsidian is open, run a sync every N minutes. Set to 0 to disable.',
          (setting) => {
            setting.addText((t) =>
              t.setValue(String(this.plugin.settings.intervalMinutes))
                .onChange(async (v) => {
                  const n = parseInt(v, 10);
                  if (!Number.isNaN(n) && n >= 0) {
                    this.plugin.settings.intervalMinutes = n;
                    await this.plugin.saveSettings();
                    this.plugin.scheduleInterval();
                  }
                })
            );
          },
        ),
        row(
          'Database path',
          'Path to Dayflow chunks.sqlite. Leave blank for the default macOS location.',
          (setting) => {
            setting.addText((t) =>
              t.setValue(this.plugin.settings.dbPath)
                .setPlaceholder('~/Library/Application Support/Dayflow/chunks.sqlite')
                .onChange(async (v) => {
                  this.plugin.settings.dbPath = v.trim();
                  await this.plugin.saveSettings();
                })
            );
          },
        ),
      ]),
      group('Formatting', [
        row(
          'Category wikilinks',
          'Render categories as [[wikilinks]] for the graph view.',
          (setting) => {
            setting.addToggle((t) =>
              t.setValue(this.plugin.settings.categoryWikilinks)
                .onChange(async (v) => {
                  this.plugin.settings.categoryWikilinks = v;
                  await this.plugin.saveSettings();
                })
            );
          },
        ),
        row(
          'Timeline card summaries',
          'Dayflow stores a one-line summary and a longer detailed summary per card. Choose which ones land in the daily note. "Detailed" and "Short" fall back to the other field when the preferred one is empty.',
          (setting) => {
            setting.addDropdown((d) =>
              d.addOptions(SUMMARY_MODES)
                .setValue(this.plugin.settings.cardSummaryMode)
                .onChange(async (v) => {
                  if (!isSummaryMode(v)) return;
                  this.plugin.settings.cardSummaryMode = v;
                  await this.plugin.saveSettings();
                })
            );
          },
        ),
        row(
          'Include deleted timeline cards',
          undefined,
          (setting) => {
            setting.addToggle((t) =>
              t.setValue(this.plugin.settings.includeDeleted)
                .onChange(async (v) => {
                  this.plugin.settings.includeDeleted = v;
                  await this.plugin.saveSettings();
                })
            );
          },
        ),
        row(
          'Append to Obsidian daily note',
          'Stamp a small Dayflow callout into the existing Daily Notes file (if any) for each synced day.',
          (setting) => {
            setting.addToggle((t) =>
              t.setValue(this.plugin.settings.appendToDailyNote)
                .onChange(async (v) => {
                  this.plugin.settings.appendToDailyNote = v;
                  await this.plugin.saveSettings();
                })
            );
          },
        ),
      ]),
      group('ActivityWatch enrichment', [
        row(
          'Enable ActivityWatch sync',
          'Off by default. When enabled, Dayflow adds per-app time from the ActivityWatch server you configure (localhost by default).',
          (setting) => {
            setting.addToggle((t) =>
              t.setValue(this.plugin.settings.awEnabled)
                .onChange(async (v) => {
                  this.plugin.settings.awEnabled = v;
                  await this.plugin.saveSettings();
                })
            );
          },
        ),
        row(
          'ActivityWatch URL',
          undefined,
          (setting) => {
            setting.addText((t) =>
              t.setValue(this.plugin.settings.awUrl)
                .setPlaceholder(DEFAULT_SETTINGS.awUrl)
                .onChange(async (v) => {
                  this.plugin.settings.awUrl = v.trim() || DEFAULT_SETTINGS.awUrl;
                  await this.plugin.saveSettings();
                })
            );
          },
        ),
        row(
          'Filter web events to browsers only',
          'Ignore browser-tab events when the active window is not a browser. Recommended.',
          (setting) => {
            setting.addToggle((t) =>
              t.setValue(this.plugin.settings.awWebBrowserOnly)
                .onChange(async (v) => {
                  this.plugin.settings.awWebBrowserOnly = v;
                  await this.plugin.saveSettings();
                })
            );
          },
        ),
      ]),
      group('Dashboards', [
        row(
          'Install Bases dashboards',
          'Drop "Recent days", "Weekly review", and "Focus performance" .base files into your output folder. Skips files that already exist.',
          (setting) => {
            setting
              .addButton((b) =>
                b.setButtonText('Install')
                  .setCta()
                  .onClick(async () => {
                    const folder = this.plugin.getOutputFolder();
                    const res = await installBases(this.plugin.app.vault, folder, false);
                    new Notice(`Installed ${res.written.length} dashboards, skipped ${res.skipped.length} existing.`, 6000);
                  })
              )
              .addButton((b) =>
                b.setButtonText('Reinstall')
                  .setClass('mod-warning')
                  .onClick(async () => {
                    const folder = this.plugin.getOutputFolder();
                    const res = await installBases(this.plugin.app.vault, folder, true);
                    new Notice(`Reinstalled ${res.written.length} dashboards (overwrote ${res.skipped.length}).`, 6000);
                  })
              );
          },
        ),
        row(
          'Run sync now',
          'Trigger an immediate sync.',
          (setting) => {
            setting.addButton((b) =>
              b.setButtonText('Sync now')
                .setCta()
                .onClick(() => this.plugin.runSyncNow())
            );
          },
        ),
        row(
          'Rebuild notes',
          'Normal syncs leave finished days alone, so formatting changes only affect new notes. This rewrites every day in the sync window (last "Days to sync" days) with the current settings.',
          (setting) => {
            setting.addButton((b) =>
              b.setButtonText('Rebuild')
                .setClass('mod-warning')
                .onClick(() => this.plugin.runSyncNow(false, true))
            );
          },
        ),
      ]),
    ];
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    for (const { heading, items } of this.getSettingDefinitions()) {
      if (heading) new Setting(containerEl).setName(heading).setHeading();
      for (const row of items) {
        const setting = new Setting(containerEl).setName(row.name);
        if (row.desc) setting.setDesc(row.desc);
        row.render(setting);
      }
    }
  }
}
