import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/svelte';
import { get } from 'svelte/store';
import App from './App.svelte';
import { downloads } from './lib/stores.js';

// Mocks for the SSE client and the REST APIs used by App.svelte on mount.
// The SSE client records the listeners registered by App so the test can
// dispatch events exactly as the server would.
const mocks = vi.hoisted(() => {
  const handlers = {};
  const sseClient = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    on: vi.fn((type, cb) => {
      (handlers[type] ||= []).push(cb);
      return () => {};
    }),
    onStatusChange: null,
    isConnected: () => true,
    emit(type, data) {
      for (const cb of handlers[type] || []) cb(data);
    },
    _handlers: handlers,
  };
  const empty = () => vi.fn().mockResolvedValue({});
  return {
    sseClient,
    SystemAPI: {
      stats: vi.fn().mockResolvedValue({}),
      status: vi.fn().mockResolvedValue({}),
      config: vi.fn().mockResolvedValue({}),
      version: vi.fn().mockResolvedValue({}),
      logs: empty(),
    },
    DownloadsAPI: {
      list: vi.fn().mockResolvedValue({ downloads: [] }),
      get: vi.fn(),
      history: vi.fn().mockResolvedValue({ downloads: [], total: 0 }),
      bulk: empty(),
      pause: empty(),
      resume: empty(),
      retry: empty(),
      remove: empty(),
      position: empty(),
      swap: empty(),
    },
    ServersAPI: {
      list: vi.fn().mockResolvedValue([]),
      connect: empty(),
      disconnect: empty(),
      remove: empty(),
    },
    WatchlistsAPI: { list: vi.fn().mockResolvedValue([]), run: vi.fn() },
    PresetsAPI: { list: vi.fn().mockResolvedValue([]) },
    ProvidersAPI: { list: vi.fn().mockResolvedValue({ states: [], insights: [] }) },
    SearchAPI: { search: vi.fn(), parse: vi.fn() },
  };
});

vi.mock('./lib/api.js', () => ({
  sseClient: mocks.sseClient,
  SystemAPI: mocks.SystemAPI,
  DownloadsAPI: mocks.DownloadsAPI,
  ServersAPI: mocks.ServersAPI,
  WatchlistsAPI: mocks.WatchlistsAPI,
  PresetsAPI: mocks.PresetsAPI,
  ProvidersAPI: mocks.ProvidersAPI,
  SearchAPI: mocks.SearchAPI,
}));

const record = (overrides = {}) => ({
  id: 102,
  pack_message: 'xdcc send #5',
  bot: 'BOT',
  server_address: 'irc.x',
  channel: '#c',
  filename: 'file.mkv',
  file_size: 100,
  status: 'queued',
  progress_bytes: 0,
  speed_bps: 0,
  retry_count: 0,
  priority: 100,
  created_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of Object.keys(mocks.sseClient._handlers)) delete mocks.sseClient._handlers[k];
  downloads.set([]);
  localStorage.clear();
});

afterEach(() => cleanup());

async function mountAndWait() {
  render(App);
  await vi.waitFor(() => {
    expect(mocks.sseClient._handlers.download_started?.length || 0).toBeGreaterThan(0);
  });
}

const wait = (ms) => new Promise(r => setTimeout(r, ms));

describe('download queue → downloading store transitions', () => {
  it('keeps a single entry when started arrives before the queued fetch', async () => {
    mocks.DownloadsAPI.get.mockResolvedValue(record({ status: 'downloading' }));
    await mountAndWait();

    mocks.sseClient.emit('download_queued', { download_id: 102 });
    mocks.sseClient.emit('download_started', { download_id: 102 });
    await wait(500);

    const dls = get(downloads);
    expect(dls.length).toBe(1);
    expect(dls[0].status).toBe('downloading');
  });

  it('a stale queued fetch does not revert a downloading entry back to queued', async () => {
    let calls = 0;
    mocks.DownloadsAPI.get.mockImplementation(async () => {
      calls++;
      // First fetch (started fallback) sees downloading; second (queued
      // debounce) returns a stale queued snapshot.
      return record({ status: calls === 1 ? 'downloading' : 'queued' });
    });
    await mountAndWait();

    mocks.sseClient.emit('download_queued', { download_id: 102 });
    mocks.sseClient.emit('download_started', { download_id: 102 });
    await wait(500);

    const dls = get(downloads);
    expect(dls.length).toBe(1);
    expect(dls[0].status).toBe('downloading');
  });

  it('does not re-add a download that already finished', async () => {
    mocks.DownloadsAPI.get.mockResolvedValue(record({ status: 'completed' }));
    await mountAndWait();

    mocks.sseClient.emit('download_queued', { download_id: 102 });
    await wait(500);

    expect(get(downloads).length).toBe(0);
  });
});
