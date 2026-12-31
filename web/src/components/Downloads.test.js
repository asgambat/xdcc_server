import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/svelte';
import Downloads from './Downloads.svelte';
import { downloads, selectedDownloads } from '../lib/stores.js';

// ---- mock api.js --------------------------------------------------------

const mocks = vi.hoisted(() => ({
  DownloadsAPI: {
    list: vi.fn(),
    history: vi.fn(),
    bulk: vi.fn(),
    deleteAllHistory: vi.fn(),
    enqueue: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    retry: vi.fn(),
    remove: vi.fn(),
    position: vi.fn(),
    swap: vi.fn(),
  },
  ServersAPI: {
    list: vi.fn(),
  },
}));

vi.mock('../lib/api.js', () => ({
  DownloadsAPI: mocks.DownloadsAPI,
  ServersAPI: mocks.ServersAPI,
}));

const downloadFixture = (overrides) => ({
  id: 1,
  pack_message: 'xdcc send #1',
  bot: 'BOT',
  server_address: 'irc.rizon.net',
  channel: '#xdcc',
  filename: 'file-a.mkv',
  file_size: 1024,
  status: 'queued',
  progress_bytes: 0,
  speed_bps: 0,
  retry_count: 0,
  priority: 100,
  created_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

beforeEach(() => {
  downloads.set([]);
  selectedDownloads.set(new Set());
  vi.clearAllMocks();
  mocks.DownloadsAPI.list.mockResolvedValue({ downloads: [], active_ids: [], count: 0 });
  mocks.DownloadsAPI.history.mockResolvedValue({ downloads: [], total: 0, page: 1, pageSize: 20 });
});

afterEach(() => {
  cleanup();
});

describe('Downloads — Active tab', () => {
  it('renders active, queued and paused sections with file names', async () => {
    mocks.DownloadsAPI.list.mockResolvedValue({
      downloads: [
        downloadFixture({ id: 1, filename: 'active.mkv', status: 'downloading', progress_bytes: 512 }),
        downloadFixture({ id: 2, filename: 'queued.mkv', status: 'queued' }),
        downloadFixture({ id: 3, filename: 'paused.mkv', status: 'paused' }),
        downloadFixture({ id: 4, filename: 'done.mkv', status: 'completed' }),
      ],
    });
    render(Downloads);

    expect(await screen.findByText('⬇️ Downloading (1)')).toBeTruthy();
    expect(screen.getByText('📋 Queued (1)')).toBeTruthy();
    expect(screen.getByText('⏸️ Paused (1)')).toBeTruthy();
    // DownloadTable renders a desktop table plus a mobile card block, so
    // filenames can appear more than once in the DOM.
    expect(screen.getAllByText('active.mkv').length).toBeGreaterThan(0);
    expect(screen.getAllByText('queued.mkv').length).toBeGreaterThan(0);
    expect(screen.getAllByText('paused.mkv').length).toBeGreaterThan(0);
    // Completed downloads are not shown in the Active tab.
    expect(screen.queryAllByText('done.mkv').length).toBe(0);
  });

  it('reorders the queue by drag and drop (swaps priorities)', async () => {
    mocks.DownloadsAPI.list.mockResolvedValue({
      downloads: [
        downloadFixture({ id: 1, filename: 'a.mkv', status: 'queued', priority: 100 }),
        downloadFixture({ id: 2, filename: 'b.mkv', status: 'queued', priority: 90 }),
      ],
    });
    mocks.DownloadsAPI.swap.mockResolvedValue({ status: 'swapped' });
    render(Downloads);
    await screen.findByText('📋 Queued (2)');

    // rows[0] is the table header; rows[1]/rows[2] are the two queue rows.
    const rows = screen.getAllByRole('row');
    expect(rows.length).toBe(3);
    await fireEvent.dragStart(rows[1]);
    await fireEvent.dragOver(rows[2]);
    await fireEvent.drop(rows[2]);

    await vi.waitFor(() => {
      expect(mocks.DownloadsAPI.swap).toHaveBeenCalledWith(1, 2);
    });
  });

  it('shows the empty state when there are no downloads', async () => {
    render(Downloads);
    expect(await screen.findByText('Start a search to find something to download')).toBeTruthy();
  });
});

describe('Downloads — History tab', () => {
  it('loads and renders the history table', async () => {
    mocks.DownloadsAPI.history.mockResolvedValue({
      downloads: [
        downloadFixture({
          id: 9,
          filename: 'old-episode.mkv',
          bot: 'HISTBOT',
          status: 'completed',
          completed_at: '2026-01-02T00:00:00Z',
        }),
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    render(Downloads);
    // Wait for the initial list() load to finish.
    await screen.findByText('Start a search to find something to download');

    await fireEvent.click(screen.getByRole('button', { name: 'History' }));

    expect(await screen.findByText('old-episode.mkv')).toBeTruthy();
    expect(screen.getByText('HISTBOT')).toBeTruthy();
    expect(screen.getByText('📜 Download History (1)')).toBeTruthy();
    expect(mocks.DownloadsAPI.history).toHaveBeenCalledWith(
      1,
      20,
      expect.objectContaining({ status_list: ['completed', 'failed', 'skipped_existing'] })
    );
  });

  it('bulk retries selected history items via the single-item endpoint', async () => {
    mocks.DownloadsAPI.history.mockResolvedValue({
      downloads: [
        downloadFixture({ id: 9, filename: 'fail-a.mkv', status: 'failed', completed_at: '2026-01-02T00:00:00Z' }),
        downloadFixture({ id: 10, filename: 'fail-b.mkv', status: 'failed', completed_at: '2026-01-02T00:00:00Z' }),
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    });
    mocks.DownloadsAPI.retry.mockResolvedValue({ status: 'queued' });
    render(Downloads);
    await screen.findByText('Start a search to find something to download');

    await fireEvent.click(screen.getByRole('button', { name: 'History' }));
    await screen.findByText('fail-a.mkv');

    // Select the two row checkboxes (index 0 is the header select-all).
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes.length).toBe(3);
    await fireEvent.click(checkboxes[1]);
    await fireEvent.click(checkboxes[2]);

    await fireEvent.click(screen.getByRole('button', { name: '🔄 Retry' }));

    await vi.waitFor(() => {
      expect(mocks.DownloadsAPI.retry).toHaveBeenCalledTimes(2);
      expect(mocks.DownloadsAPI.retry).toHaveBeenCalledWith(9);
      expect(mocks.DownloadsAPI.retry).toHaveBeenCalledWith(10);
    });
    // History is reloaded after the retry.
    await vi.waitFor(() => {
      expect(mocks.DownloadsAPI.history.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('shows the error message for failed history items', async () => {
    mocks.DownloadsAPI.history.mockResolvedValue({
      downloads: [
        downloadFixture({
          id: 11,
          filename: 'fail-c.mkv',
          status: 'failed',
          error_message: 'DCC transfer timed out',
          completed_at: '2026-01-02T00:00:00Z',
        }),
        downloadFixture({ id: 12, filename: 'ok.mkv', status: 'completed', completed_at: '2026-01-02T00:00:00Z' }),
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    });
    render(Downloads);
    await screen.findByText('Start a search to find something to download');

    await fireEvent.click(screen.getByRole('button', { name: 'History' }));

    // Failed row shows its error message; completed row shows the em dash.
    expect(await screen.findByText('DCC transfer timed out')).toBeTruthy();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });
});

describe('Downloads — Manual download modal', () => {
  it('opens the modal, lists only connected servers, and enqueues the pack', async () => {
    mocks.ServersAPI.list.mockResolvedValue([
      { id: 1, address: 'irc.rizon.net', port: 6667, status: 'connected' },
      { id: 2, address: 'irc.offline.net', port: 6667, status: 'disconnected' },
    ]);
    mocks.DownloadsAPI.history.mockResolvedValue({
      downloads: [
        downloadFixture({ id: 1, bot: 'BotA' }),
        downloadFixture({ id: 2, bot: 'BotA' }),
        downloadFixture({ id: 3, bot: 'BotB' }),
      ],
      total: 3,
      page: 1,
      pageSize: 20,
    });
    mocks.DownloadsAPI.enqueue.mockResolvedValue({ id: 77 });

    render(Downloads);
    await screen.findByText('Start a search to find something to download');

    await fireEvent.click(screen.getByRole('button', { name: '+ Manual Download' }));

    expect(await screen.findByRole('dialog')).toBeTruthy();
    // Only the connected server is offered.
    expect(screen.getByText('irc.rizon.net:6667')).toBeTruthy();
    expect(screen.queryByText('irc.offline.net:6667')).toBeNull();
    // Recent bots are deduplicated and rendered as chips.
    expect(screen.getAllByRole('button', { name: 'BotA' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'BotB' })).toBeTruthy();

    // Fill the form. Selects bind on 'change', text/number inputs on 'input'.
    await fireEvent.change(screen.getByLabelText(/^Server/), { target: { value: '1' } });
    await fireEvent.input(screen.getByLabelText(/Bot Name/), { target: { value: 'BotA' } });
    await fireEvent.input(screen.getByLabelText(/Pack Number/), { target: { value: '42' } });

    const addBtn = /** @type {HTMLButtonElement} */ (screen.getByRole('button', { name: 'ADD' }));
    expect(addBtn.disabled).toBe(false);
    await fireEvent.click(addBtn);

    await vi.waitFor(() => {
      expect(mocks.DownloadsAPI.enqueue).toHaveBeenCalledWith({
        pack_message: 'xdcc send #42',
        bot: 'BotA',
        server_address: 'irc.rizon.net',
        channel: '',
        fallback_channel: '',
        filename: '',
        file_size: 0,
      });
    });
    // Modal closes after a successful enqueue.
    await vi.waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });
});
