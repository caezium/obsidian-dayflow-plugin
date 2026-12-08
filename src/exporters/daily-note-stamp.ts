/**
 * Append a small callout block into the user's Daily Notes file (the one
 * managed by Obsidian's core Daily Notes plugin or Periodic Notes) linking
 * the Dayflow daily note for that day.
 *
 * We honor either plugin if present and fall back to a sensible default
 * filename if neither is active.
 */
import type { Moment } from 'moment';
import { moment as obsidianMoment, type App, type TFile, type Vault } from 'obsidian';

const STAMP_BEGIN = '<!-- dayflow-stamp:begin -->';
const STAMP_END = '<!-- dayflow-stamp:end -->';

const DEFAULT_FORMAT = 'YYYY-MM-DD';

interface DailyNotesConfig {
  folder?: string;
  format?: string;
}

interface PeriodicNotesPlugin {
  settings?: { daily?: DailyNotesConfig & { enabled?: boolean } };
  // The calendar-set beta looks up the date in the active calendar.
  calendarSetManager?: { getActiveConfig(granularity: 'day'): { enabled?: boolean } };
  getPeriodicNote?(granularity: 'day', date: Moment): TFile | null;
}

interface NotePlugins {
  plugins?: { getPlugin(id: 'periodic-notes'): PeriodicNotesPlugin | null };
  internalPlugins?: {
    plugins: Record<string, { instance?: { options?: DailyNotesConfig } }>;
  };
}

function findDailyNote(app: App, vault: Vault, dayString: string): TFile | null {
  const plugins = app as unknown as NotePlugins;
  const date = (obsidianMoment as unknown as typeof window.moment)(dayString, DEFAULT_FORMAT, true);
  if (!date?.isValid()) return null;

  const periodic = plugins.plugins?.getPlugin('periodic-notes');
  if (periodic?.calendarSetManager) {
    try {
      if (periodic.calendarSetManager.getActiveConfig('day').enabled) {
        // Never fall through to another calendar when the intended note is missing.
        const note = periodic.getPeriodicNote?.('day', date);
        return note ? vault.getFileByPath(note.path) : null;
      }
    } catch {
      // The beta can be loaded before its active set/cache is ready. Try next sync.
      return null;
    }
  }

  const legacy = periodic?.settings?.daily;
  const config = legacy?.enabled ? legacy : plugins.internalPlugins?.plugins?.['daily-notes']?.instance?.options;
  const filename = date.format(config?.format || DEFAULT_FORMAT);
  const segments = [config?.folder?.trim(), filename + '.md'].filter(Boolean).join('/').split('/')
    .filter((segment) => segment && segment !== '.');
  if (segments.includes('..')) return null;
  return vault.getFileByPath(segments.join('/'));
}

function buildStamp(dayflowNotePath: string, totalMinutes: number, focusPct: number | null): string {
  const hours = (totalMinutes / 60).toFixed(1);
  const focusLine = focusPct != null ? ` · 🎯 ${Math.round(focusPct)}%` : '';
  return [
    STAMP_BEGIN,
    `> [!info]+ Dayflow`,
    `> **${hours}h** tracked${focusLine} · [[${dayflowNotePath}|See full timeline →]]`,
    STAMP_END,
  ].join('\n');
}

/**
 * Insert or update the Dayflow stamp inside the user's daily note for `dayString`.
 * Returns the path written, or null if the user's daily note doesn't exist
 * (we don't create one — that's the user's daily-notes plugin's job).
 */
export async function stampDailyNote(
  app: App,
  vault: Vault,
  dayString: string,
  dayflowNoteBasename: string,
  totalMinutes: number,
  focusPct: number | null
): Promise<string | null> {
  const file = findDailyNote(app, vault, dayString);
  if (!file) return null;
  const path = file.path;

  const stampBlock = buildStamp(dayflowNoteBasename, totalMinutes, focusPct);
  // Compute the change from the current text inside Obsidian's atomic edit,
  // rather than writing back a copy read earlier in the sync.
  await vault.process(file, (existing) => {
    const newline = /\r?\n/.exec(existing)?.[0] ?? '\n';
    const block = stampBlock.replace(/\n/g, newline);
    const markers = [...existing.matchAll(/^<!-- dayflow-stamp:(begin|end) -->(?=\r?$)/gm)];
    if (markers.length) {
      // An incomplete or ambiguous marker pair is not permission to replace prose.
      const [begin, end] = markers;
      if (markers.length !== 2 || begin?.[1] !== 'begin' || end?.[1] !== 'end') return existing;
      return existing.slice(0, begin.index) + block + existing.slice(end.index! + STAMP_END.length);
    }

    // Preserve all existing characters, including markdown hard-break spaces.
    const separator = existing.length === 0 || /(?:\r?\n){2}$/.test(existing)
      ? '' : existing.endsWith('\n') ? newline : newline + newline;
    return existing + separator + block + newline;
  });
  return path;
}
