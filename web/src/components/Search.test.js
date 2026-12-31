import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/svelte';
import Search from './Search.svelte';
import { searchResults, pendingSearchQuery } from '../lib/stores.js';

// ---- mock api.js --------------------------------------------------------

const mocks = vi.hoisted(() => ({
  SearchAPI: { search: vi.fn(), parse: vi.fn() },
  DownloadsAPI: { enqueue: vi.fn() },
  ProvidersAPI: { list: vi.fn() },
  PresetsAPI: { create: vi.fn() },
}));

vi.mock('../lib/api.js', () => ({
  SearchAPI: mocks.SearchAPI,
  DownloadsAPI: mocks.DownloadsAPI,
  ProvidersAPI: mocks.ProvidersAPI,
  PresetsAPI: mocks.PresetsAPI,
}));

const packFixture = (overrides) => ({
  server: { address: 'irc.rizon.net', port: 6667 },
  bot: 'BOT',
  pack_number: 1,
  channel: '#xdcc',
  filename: 'ubuntu.iso',
  size: 1024,
  ...overrides,
});

beforeEach(() => {
  searchResults.set(null);
  pendingSearchQuery.set('');
  localStorage.clear();
  vi.clearAllMocks();
  mocks.ProvidersAPI.list.mockResolvedValue({
    states: [
      { name: 'nibl', status: 'ok' },
      { name: 'subsplease', status: 'ok' },
    ],
    insights: [
      { name: 'nibl', enabled: true },
      { name: 'subsplease', enabled: true },
    ],
  });
});

afterEach(() => {
  cleanup();
});

describe('Search — initial state', () => {
  it('renders the search form, provider toggles and the empty state', async () => {
    render(Search);

    expect(screen.getByPlaceholderText('e.g. Ubuntu 24.04')).toBeTruthy();
    expect(screen.getByRole('button', { name: '🔍 Search' })).toBeTruthy();
    expect(screen.getByText('Search for XDCC packs')).toBeTruthy();

    // Providers load asynchronously on mount.
    expect(await screen.findByRole('button', { name: 'nibl' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'subsplease' })).toBeTruthy();
  });
});

describe('Search — execution', () => {
  it('searches with the query and all providers, then renders result rows', async () => {
    mocks.SearchAPI.search.mockResolvedValue({
      packs: [
        packFixture({ filename: 'ubuntu-24.04.iso', bot: 'NIBL' }),
        packFixture({ filename: 'debian-13.iso', pack_number: 2 }),
      ],
      total: 2,
      page: 1,
      page_size: 50,
      provenance: 'live',
      providers: [{ name: 'nibl', status: 'ok' }],
    });
    render(Search);
    await screen.findByRole('button', { name: 'nibl' });

    await fireEvent.input(screen.getByPlaceholderText('e.g. Ubuntu 24.04'), { target: { value: 'ubuntu' } });
    await fireEvent.click(screen.getByRole('button', { name: '🔍 Search' }));

    expect(await screen.findByText('ubuntu-24.04.iso')).toBeTruthy();
    expect(screen.getByText('debian-13.iso')).toBeTruthy();
    expect(screen.getByText('2 packs found')).toBeTruthy();
    expect(mocks.SearchAPI.search).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'ubuntu', providers: ['nibl', 'subsplease'], pageSize: 50 })
    );
  });

  it('shows the error state when the search fails', async () => {
    mocks.SearchAPI.search.mockRejectedValue(new Error('network down'));
    render(Search);
    await screen.findByRole('button', { name: 'nibl' });

    await fireEvent.input(screen.getByPlaceholderText('e.g. Ubuntu 24.04'), { target: { value: 'ubuntu' } });
    await fireEvent.click(screen.getByRole('button', { name: '🔍 Search' }));

    expect(await screen.findByText('Search failed')).toBeTruthy();
    expect(screen.getByText('network down')).toBeTruthy();
  });

  it('filters results client-side by name', async () => {
    mocks.SearchAPI.search.mockResolvedValue({
      packs: [
        packFixture({ filename: 'ubuntu-24.04.iso' }),
        packFixture({ filename: 'debian-13.iso', pack_number: 2 }),
      ],
      total: 2,
      page: 1,
      page_size: 50,
      provenance: 'live',
      providers: [],
    });
    render(Search);
    await screen.findByRole('button', { name: 'nibl' });

    await fireEvent.input(screen.getByPlaceholderText('e.g. Ubuntu 24.04'), { target: { value: 'ubuntu' } });
    await fireEvent.click(screen.getByRole('button', { name: '🔍 Search' }));
    await screen.findByText('ubuntu-24.04.iso');

    // Filtering to a non-matching name hides all rows.
    await fireEvent.input(screen.getByPlaceholderText('Filter by name...'), { target: { value: 'zzz' } });
    expect(await screen.findByText('All 2 results filtered out')).toBeTruthy();
    expect(screen.queryByText('ubuntu-24.04.iso')).toBeNull();

    // Filtering back to a matching name shows only the matching row.
    await fireEvent.input(screen.getByPlaceholderText('Filter by name...'), { target: { value: 'ubuntu' } });
    expect(await screen.findByText('ubuntu-24.04.iso')).toBeTruthy();
    expect(screen.queryByText('debian-13.iso')).toBeNull();
  });

  it('filters results client-side by channel', async () => {
    mocks.SearchAPI.search.mockResolvedValue({
      packs: [
        packFixture({ filename: 'ubuntu-24.04.iso', channel: '#tlt' }),
        packFixture({ filename: 'debian-13.iso', pack_number: 2, channel: '#xdcc' }),
      ],
      total: 2,
      page: 1,
      page_size: 50,
      provenance: 'live',
      providers: [],
    });
    render(Search);
    await screen.findByRole('button', { name: 'nibl' });

    await fireEvent.input(screen.getByPlaceholderText('e.g. Ubuntu 24.04'), { target: { value: 'ubuntu' } });
    await fireEvent.click(screen.getByRole('button', { name: '🔍 Search' }));
    await screen.findByText('ubuntu-24.04.iso');

    // Filtering to a non-matching channel hides all rows.
    await fireEvent.input(screen.getByPlaceholderText('Filter by channel...'), { target: { value: '#zzz' } });
    expect(await screen.findByText('All 2 results filtered out')).toBeTruthy();
    expect(screen.queryByText('ubuntu-24.04.iso')).toBeNull();

    // Filtering to a matching channel shows only the matching row.
    await fireEvent.input(screen.getByPlaceholderText('Filter by channel...'), { target: { value: '#tlt' } });
    expect(await screen.findByText('ubuntu-24.04.iso')).toBeTruthy();
    expect(screen.queryByText('debian-13.iso')).toBeNull();
  });
});
