import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  formatBytes,
  formatSpeed,
  formatETA,
  formatUptime,
  timeAgo,
  escapeHtml,
  normalizeSize,
  debounce,
  disabledReason,
  serverConnectionReason,
  channelJoinedReason,
} from './utils.js';

describe('formatBytes', () => {
  it('returns 0 B for zero/undefined', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(undefined)).toBe('0 B');
  });
  it('formats bytes without decimals', () => {
    expect(formatBytes(512)).toBe('512 B');
  });
  it('formats KB/MB/GB with one decimal', () => {
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(1024 * 1024 * 1024)).toBe('1.0 GB');
  });
});

describe('formatSpeed', () => {
  it('returns em-dash for zero/negative', () => {
    expect(formatSpeed(0)).toBe('—');
    expect(formatSpeed(-5)).toBe('—');
  });
  it('formats bytes per second', () => {
    expect(formatSpeed(2048)).toBe('2.0 KB/s');
  });
});

describe('formatETA', () => {
  it('returns em-dash when inputs are missing', () => {
    expect(formatETA(0, 100)).toBe('—');
    expect(formatETA(100, 0)).toBe('—');
    expect(formatETA(100, -1)).toBe('—');
  });
  it('formats seconds', () => {
    expect(formatETA(30, 1)).toBe('30s');
  });
  it('formats minutes and seconds', () => {
    expect(formatETA(90, 1)).toBe('1m 30s');
  });
  it('formats hours and minutes', () => {
    expect(formatETA(3600, 1)).toBe('1h 0m');
    expect(formatETA(5400, 1)).toBe('1h 30m');
  });
});

describe('formatUptime', () => {
  it('returns em-dash for zero/negative', () => {
    expect(formatUptime(0)).toBe('—');
    expect(formatUptime(-1)).toBe('—');
  });
  it('formats seconds/minutes/hours/days', () => {
    expect(formatUptime(45)).toBe('45s');
    expect(formatUptime(65)).toBe('1m 5s');
    expect(formatUptime(3720)).toBe('1h 2m');
    expect(formatUptime(90000)).toBe('1d 1h');
  });
});

describe('timeAgo', () => {
  it('returns em-dash for missing input', () => {
    expect(timeAgo(null)).toBe('—');
    expect(timeAgo('')).toBe('—');
  });
  it('returns just now for recent dates', () => {
    expect(timeAgo(new Date(Date.now() - 5 * 1000).toISOString())).toBe('just now');
  });
  it('returns minutes/hours/days ago', () => {
    expect(timeAgo(new Date(Date.now() - 2 * 60 * 1000).toISOString())).toBe('2m ago');
    expect(timeAgo(new Date(Date.now() - 3 * 3600 * 1000).toISOString())).toBe('3h ago');
    expect(timeAgo(new Date(Date.now() - 4 * 86400 * 1000).toISOString())).toBe('4d ago');
  });
});

describe('escapeHtml', () => {
  it('returns empty string for null/undefined', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });
  it('escapes HTML special characters', () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(escapeHtml("it's")).toBe('it&#039;s');
  });
  it('leaves plain text unchanged', () => {
    expect(escapeHtml('hello world')).toBe('hello world');
  });
});

describe('normalizeSize', () => {
  it('appends MB to plain numbers', () => {
    expect(normalizeSize('500')).toBe('500MB');
    expect(normalizeSize('  1  ')).toBe('1MB');
  });
  it('leaves strings with units unchanged', () => {
    expect(normalizeSize('1.5GB')).toBe('1.5GB');
    expect(normalizeSize('500MB')).toBe('500MB');
  });
  it('handles empty input', () => {
    expect(normalizeSize('')).toBe('');
    expect(normalizeSize(null)).toBe('');
  });
});

describe('debounce', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('executes the wrapped function once after the delay', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const debounced = debounce(fn, 100);
    debounced();
    debounced();
    debounced();
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('passes arguments through', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const debounced = debounce(fn, 50);
    debounced('a', 1);
    vi.advanceTimersByTime(50);
    expect(fn).toHaveBeenCalledWith('a', 1);
  });
});

describe('disabledReason', () => {
  const labels = { enabled: 'Join channel', disabled: 'Connect first' };
  it('returns disabled state with title and ariaLabel', () => {
    const r = disabledReason(true, labels);
    expect(r.disabled).toBe(true);
    expect(r.title).toBe('Connect first');
    expect(r.ariaLabel).toBe('Join channel (disabled: Connect first)');
  });
  it('returns enabled state when not disabled', () => {
    const r = disabledReason(false, labels);
    expect(r.disabled).toBe(false);
    expect(r.title).toBe('Join channel');
    expect(r.ariaLabel).toBe('Join channel');
  });
});

describe('serverConnectionReason', () => {
  it('returns null when connected', () => {
    expect(serverConnectionReason('connected')).toBeNull();
  });
  it('returns a reason object when not connected', () => {
    const r = serverConnectionReason('disconnected');
    expect(r).not.toBeNull();
    expect(r.disabled).toBe(true);
    expect(r.title).toContain('Connect to the server first');
  });
});

describe('channelJoinedReason', () => {
  it('returns null when joined', () => {
    expect(channelJoinedReason(true, '#xdcc')).toBeNull();
  });
  it('returns a reason object when not joined', () => {
    const r = channelJoinedReason(false, '#xdcc');
    expect(r).not.toBeNull();
    expect(r.disabled).toBe(true);
    expect(r.title).toContain('#xdcc');
  });
});
