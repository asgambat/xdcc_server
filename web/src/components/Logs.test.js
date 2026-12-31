import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/svelte';
import Logs from './Logs.svelte';

// ---- mock api.js --------------------------------------------------------

const mocks = vi.hoisted(() => ({
  SystemAPI: { logs: vi.fn() },
  sseClient: { on: vi.fn(() => () => {}) },
}));

vi.mock('../lib/api.js', () => ({
  SystemAPI: mocks.SystemAPI,
  sseClient: mocks.sseClient,
}));

const logFixture = (level, message) => ({ timestamp: '2026-01-01T10:00:00Z', level, message });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.SystemAPI.logs.mockResolvedValue({
    logs: [
      logFixture('INFO', 'server started'),
      logFixture('WARN', 'disk space low'),
      logFixture('ERROR', 'transfer failed'),
      logFixture('DEBUG', 'irc raw line'),
    ],
  });
});

afterEach(() => {
  cleanup();
});

describe('Logs — level filter', () => {
  it('renders log entries from the REST fetch', async () => {
    render(Logs);
    expect(await screen.findByText('server started')).toBeTruthy();
    expect(screen.getByText('disk space low')).toBeTruthy();
    expect(screen.getByText('transfer failed')).toBeTruthy();
    expect(screen.getByText('irc raw line')).toBeTruthy();
    expect(mocks.SystemAPI.logs).toHaveBeenCalledWith(100);
  });

  it('filters displayed entries by level chips', async () => {
    render(Logs);
    await screen.findByText('server started');

    // Turn INFO off: its entry disappears, others stay.
    await fireEvent.click(screen.getByRole('button', { name: 'INFO' }));
    expect(screen.queryByText('server started')).toBeNull();
    expect(screen.getByText('disk space low')).toBeTruthy();
    expect(screen.getByText('transfer failed')).toBeTruthy();

    // Turn WARN off too.
    await fireEvent.click(screen.getByRole('button', { name: 'WARN' }));
    expect(screen.queryByText('disk space low')).toBeNull();
    expect(screen.getByText('transfer failed')).toBeTruthy();

    // Turn INFO back on: its entry reappears.
    await fireEvent.click(screen.getByRole('button', { name: 'INFO' }));
    expect(screen.getByText('server started')).toBeTruthy();
  });

  it('keeps at least one level selected', async () => {
    render(Logs);
    await screen.findByText('server started');

    // Toggle off all four chips — the last one cannot be disabled.
    for (const lvl of ['DEBUG', 'INFO', 'WARN', 'ERROR']) {
      await fireEvent.click(screen.getByRole('button', { name: lvl }));
    }

    // Only ERROR remains active, so only its entry is shown.
    expect(screen.getByText('transfer failed')).toBeTruthy();
    expect(screen.queryByText('server started')).toBeNull();
  });

  it('shows a "show all" chip when a level is filtered out', async () => {
    render(Logs);
    await screen.findByText('server started');

    expect(screen.queryByRole('button', { name: '✕ All' })).toBeNull();

    await fireEvent.click(screen.getByRole('button', { name: 'DEBUG' }));
    expect(screen.getByRole('button', { name: '✕ All' })).toBeTruthy();

    // Clicking "✕ All" restores every level.
    await fireEvent.click(screen.getByRole('button', { name: '✕ All' }));
    expect(screen.getByText('irc raw line')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '✕ All' })).toBeNull();
  });
});
