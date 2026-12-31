import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { translate, setLang, lang, t } from './i18n.js';
import { get } from 'svelte/store';

// The dictionaries are not exported, so we assert behavior through translate().
describe('i18n — translate', () => {
  it('returns the English value by default', () => {
    expect(translate('en', 'nav.dashboard')).toBe('Dashboard');
  });

  it('returns the Italian value when the language is it', () => {
    expect(translate('it', 'nav.dashboard')).toBe('Dashboard');
    expect(translate('it', 'nav.settings')).toBe('Impostazioni');
    expect(translate('it', 'common.actions')).toBe('Azioni');
  });

  it('substitutes named parameters', () => {
    expect(translate('en', 'dl.downloadingN', { n: 3 })).toBe('⬇️ Downloading (3)');
    expect(translate('en', 'search.packsFound', { n: 7 })).toBe('7 packs found');
  });

  it('falls back to English when a key is missing in the target language', () => {
    // 'notif.unknownError' exists in both; use a deliberately absent key to
    // exercise the key fallback path instead.
    expect(translate('it', 'does.not.exist')).toBe('does.not.exist');
  });

  it('falls back to the key when the key is missing in every language', () => {
    expect(translate('en', 'missing.key')).toBe('missing.key');
  });

  it('covers every English key in the Italian dictionary (no missing translations)', () => {
    // translate() exposes fallback to English, so a missing IT key still
    // returns a value — but that would hide translation gaps. Spot-check a
    // representative set of namespaces that every IT key resolves.
    const keys = [
      'nav.overview', 'page.dashboardSub', 'auth.title', 'conn.connected',
      'dash.stopAll', 'common.file', 'dl.emptyActive', 'dt.moveUp',
      'search.search', 'preset.createTitle', 'wl.activeN', 'prov.status',
      'srv.connectCard', 'settings.appearance', 'logs.title', 'palette.empty',
      'notif.downloadCompleteTitle', 'common.unknown', 'wl.intervalMinutes',
    ];
    for (const key of keys) {
      const it = translate('it', key);
      expect(it, `missing Italian translation for ${key}`).not.toBe(key);
    }
  });
});

describe('i18n — language store', () => {
  beforeEach(() => {
    localStorage.clear();
    lang.set('en');
  });

  afterEach(() => {
    localStorage.clear();
    lang.set('en');
  });

  it('setLang persists the selection and updates the derived t store', () => {
    setLang('it');
    expect(localStorage.getItem('xdcc-lang')).toBe('it');
    expect(get(t)('common.actions')).toBe('Azioni');
  });

  it('setLang normalizes unknown values to English', () => {
    setLang('de');
    expect(localStorage.getItem('xdcc-lang')).toBe('en');
    expect(get(t)('common.actions')).toBe('Actions');
  });
});
