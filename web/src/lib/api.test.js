import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { api, SSEClient } from './api.js';
import * as stores from './stores.js';

// ---- fetch stubs -------------------------------------------------------

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

let originalFetch;
let originalEventSource;

beforeEach(() => {
  originalFetch = globalThis.fetch;
  originalEventSource = globalThis.EventSource;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.EventSource = originalEventSource;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('api.request', () => {
  it('GETs a path and returns the parsed JSON', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(200, { servers: [] }));
    const result = await api.get('/servers');
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/servers',
      expect.objectContaining({ method: 'GET' })
    );
    expect(result).toEqual({ servers: [] });
  });

  it('POSTs a JSON body', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(201, { id: 7 }));
    const result = await api.post('/downloads', { pack_message: 'xdcc send #1' });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/downloads',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ pack_message: 'xdcc send #1' }),
      })
    );
    expect(result).toEqual({ id: 7 });
  });

  it('returns null on 204', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 204, json: async () => ({}) });
    const result = await api.del('/servers/1');
    expect(result).toBeNull();
  });

  it('throws the server error message on failure', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(500, { error: { message: 'boom' } }));
    await expect(api.get('/servers')).rejects.toThrow('boom');
  });

  it('falls back to the HTTP status when no error body', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => { throw new Error('no body'); } });
    await expect(api.get('/servers')).rejects.toThrow('HTTP 503');
  });

  it('notifies auth failure on 401', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(401, { error: { message: 'unauthorized' } }));
    const spy = vi.spyOn(stores, 'notifyAuthFailure').mockImplementation(() => {});
    await expect(api.get('/config', { adminToken: 'tok' })).rejects.toThrow('unauthorized');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/config',
      expect.objectContaining({ headers: expect.objectContaining({ 'X-Admin-Token': 'tok' }) })
    );
  });

  it('rejects with a timeout message when the request hangs', async () => {
    globalThis.fetch = vi.fn().mockImplementation((_url, opts) => new Promise((_, reject) => {
      opts.signal.addEventListener('abort', () => {
        const e = new Error('Aborted');
        e.name = 'AbortError';
        reject(e);
      });
    }));
    vi.useFakeTimers();
    const pending = api.get('/servers', { timeoutMs: 10 });
    const assertion = expect(pending).rejects.toThrow('Request timeout');
    vi.advanceTimersByTime(10);
    await assertion;
  });
});

// ---- SSEClient ---------------------------------------------------------

// jsdom does not implement EventSource, so we provide a controllable fake.
class FakeEventSource {
  static instances = [];
  // The real EventSource exposes these constants; jsconfig.checkJs requires
  // them for the assignment to globalThis.EventSource to typecheck.
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  constructor(url) {
    this.url = url;
    this.listeners = {};
    FakeEventSource.instances.push(this);
  }
  addEventListener(type, cb) {
    (this.listeners[type] ||= []).push(cb);
  }
  close() {}
}

describe('SSEClient', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
  });

  it('connects to /api/events', () => {
    // checkJs requires the full EventSource interface; the fake only implements
    // what SSEClient uses, so cast it (test stub, not production code).
    globalThis.EventSource = /** @type {any} */ (FakeEventSource);
    const c = new SSEClient();
    c.connect();
    const es = FakeEventSource.instances[0];
    expect(es).toBeDefined();
    expect(es.url).toBe('/api/events');
    c.disconnect();
  });

  it('dispatches parsed event data to registered listeners', () => {
    // checkJs requires the full EventSource interface; the fake only implements
    // what SSEClient uses, so cast it (test stub, not production code).
    globalThis.EventSource = /** @type {any} */ (FakeEventSource);
    const c = new SSEClient();
    const cb = vi.fn();
    c.on('download_completed', cb);
    c.connect();
    const es = FakeEventSource.instances[0];
    const payload = { download_id: 1, filename: 'file.mkv' };
    const handler = es.listeners['download_completed'][0];
    expect(handler).toBeDefined();
    handler({ data: JSON.stringify(payload), lastEventId: '5' });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(expect.objectContaining({ download_id: 1, filename: 'file.mkv' }));
    c.disconnect();
  });

  it('marks the client disconnected and stops the stream on disconnect', () => {
    // checkJs requires the full EventSource interface; the fake only implements
    // what SSEClient uses, so cast it (test stub, not production code).
    globalThis.EventSource = /** @type {any} */ (FakeEventSource);
    const c = new SSEClient();
    c.connect();
    const es = FakeEventSource.instances[0];
    // connected is set on onopen (or on receiving any event) — simulate it.
    es.onopen();
    expect(c.isConnected()).toBe(true);
    c.disconnect();
    expect(c.isConnected()).toBe(false);
  });

  it('ignores malformed event data without throwing', () => {
    // checkJs requires the full EventSource interface; the fake only implements
    // what SSEClient uses, so cast it (test stub, not production code).
    globalThis.EventSource = /** @type {any} */ (FakeEventSource);
    const c = new SSEClient();
    const cb = vi.fn();
    c.on('download_progress', cb);
    c.connect();
    const es = FakeEventSource.instances[0];
    const handler = es.listeners['download_progress'][0];
    expect(() => handler({ data: 'not-json', lastEventId: '' })).not.toThrow();
    expect(cb).not.toHaveBeenCalled();
    c.disconnect();
  });
});
