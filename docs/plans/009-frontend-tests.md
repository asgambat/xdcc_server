# Plan 009: Add frontend unit tests (Vitest + Testing Library)

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `docs/plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 2f576b3..HEAD -- web/package.json web/vite.config.js web/src/lib web/src/components/ConnectionStatus.svelte .github/workflows/test.yml`
> If any of those changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests
- **Planned at**: commit `2f576b3`, 2026-08-17

## Why this matters

The Svelte 5 frontend (`web/src`, 22 files) has **zero automated tests**:
`find web/src -name '*test*'` returns nothing, and `web/package.json` has no
`test` script. The CI workflow (`test.yml`) runs `npm test 2>/dev/null || echo
"No frontend tests script found..."` with `continue-on-error: true`, so
frontend regressions (e.g. the SSE event handling, the `api.js` request layer,
the formatting helpers used across every table) ship silently. Pure functions
like `formatBytes`/`formatETA`/`escapeHtml` in `web/src/lib/utils.js` and the
`api.request`/`SSEClient` machinery in `web/src/lib/api.js` are high-value,
low-effort test targets. This plan adds Vitest + Testing Library, unit tests
for `utils.js` and `api.js`, one component test, and makes CI run the suite
for real.

## Current state

Files in scope:

- `web/package.json` — scripts: `dev`, `build`, `preview`, `check`; devDeps:
  `@sveltejs/vite-plugin-svelte ^5.0.3`, `svelte ^5.25.3`, `svelte-check ^4.5.0`,
  `vite ^6.3.1`. No test tooling.
- `web/vite.config.js` — plain Vite config with the Svelte plugin.
- `web/jsconfig.json` — `checkJs: true`, includes `src/**/*.js` and
  `src/**/*.svelte` (so test files under `src/` WILL be typechecked by
  `svelte-check` — import `describe/it/expect` from `vitest` explicitly,
  do NOT rely on globals).
- `web/src/lib/utils.js` — pure helpers: `formatBytes`, `formatSpeed`,
  `formatETA`, `formatUptime`, `timeAgo`, `escapeHtml`, `statusBadge`,
  `normalizeSize`, `debounce`, `disabledReason`, `serverConnectionReason`,
  `channelJoinedReason`, `createEditFormFocuser`.
- `web/src/lib/api.js` — `api.request` (fetch wrapper with timeout, admin
  token, 401 → `notifyAuthFailure`), `ServersAPI`/`DownloadsAPI`/etc., and
  the `SSEClient` class (uses `new EventSource(url)`; jsdom does NOT
  implement `EventSource`, so tests must stub it).
- `web/src/lib/stores.js` — Svelte stores; `sseStatus` is a writable store
  (line 16), `toasts` (line 18), `getAdminToken` (line 41).
- `web/src/components/ConnectionStatus.svelte` — renders "Connected /
  Reconnecting... / Disconnected" from `$sseStatus`; ideal minimal component
  test target.
- `.github/workflows/test.yml` — step "Run frontend tests if available":
  `npm test 2>/dev/null || echo "No frontend tests script found, skipping..."`
  with `continue-on-error: true`.

Repo conventions: frontend uses plain JS (no TypeScript), Svelte 5 runes
where applicable, Vite 6. The `check` script (`svelte-check --tsconfig
./jsconfig.json`) must keep passing — test files must be typecheck-clean.

## Commands you will need

| Purpose              | Command                                  | Expected on success |
|----------------------|------------------------------------------|---------------------|
| Install deps         | `cd web && npm install`                  | exit 0              |
| Run frontend tests   | `cd web && npm test`                     | all pass            |
| Typecheck            | `cd web && npm run check`                | exit 0              |
| Build                | `cd web && npm run build`                | exit 0              |
| Full CI check        | `task check`                             | exit 0              |

## Scope

**In scope** (the only files you should modify):

- `web/package.json` — add devDeps + `test` script.
- `web/vite.config.js` — add Vitest config (environment, include pattern).
- `web/src/lib/utils.test.js` — new.
- `web/src/lib/api.test.js` — new.
- `web/src/components/ConnectionStatus.test.js` — new.
- `.github/workflows/test.yml` — make the frontend-test step fail on failure.

**Out of scope** (do NOT touch):

- `web/src/lib/utils.js`, `web/src/lib/api.js`, `web/src/lib/stores.js`,
  `web/src/components/ConnectionStatus.svelte` — production code; tests only.
- Any other component or page — one component test is enough for this plan.
- The Go side entirely.
- `web/jsconfig.json` — no changes needed (explicit vitest imports keep
  `svelte-check` happy).

## Git workflow

- Branch: `advisor/009-frontend-tests`
- One commit per logical step is fine, or one combined commit at the end.
- Message style: short, lowercase (e.g. `add frontend unit tests`).
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Add test dependencies and the `test` script

In `web/package.json`:

1. Add to `scripts`:
   ```json
   "test": "vitest run"
   ```
2. Add to `devDependencies`:
   ```json
   "vitest": "^3.2.0",
   "@testing-library/svelte": "^5.2.0",
   "jsdom": "^26.0.0"
   ```

   (Versions are minimums compatible with Vite 6 / Svelte 5. If `npm install`
   resolves newer minors, that is fine.)

**Verify**: `cd web && npm install` → exit 0.

### Step 2: Configure Vitest in `vite.config.js`

Replace the current content of `web/vite.config.js`:

```js
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  plugins: [svelte()],
  root: '.',
  base: '/',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    copyPublicDir: true,
    sourcemap: false,
  },
});
```

with:

```js
/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  plugins: [svelte()],
  root: '.',
  base: '/',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    copyPublicDir: true,
    sourcemap: false,
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.js'],
  },
});
```

**Verify**: `cd web && npx vitest run --passWithNoTests` → exits 0 (no test
files yet, so `--passWithNoTests` is required at this point; it will be
unnecessary after Step 4).

### Step 3: Write `web/src/lib/utils.test.js`

Create `web/src/lib/utils.test.js` covering the pure helpers. Import
`describe, it, expect` from `'vitest'` explicitly. Cover at minimum:

- `formatBytes`: `0` → `'0 B'`; `1024` → `'1.0 KB'`; `1536` → `'1.5 KB'`;
  `1024*1024*1024` → `'1.0 GB'`.
- `formatSpeed`: `0`/negative → `'—'`; `2048` → `'2.0 KB/s'`.
- `formatETA`: missing args → `'—'`; `3600` bytes at `1` B/s → `'1h 0m'`;
  `90` at `1` → `'1m 30s'`; `30` at `1` → `'30s'`.
- `formatUptime`: `0` → `'—'`; `65` → `'1m 5s'`; `90000` → `'1d 1h'`.
- `timeAgo`: null → `'—'`; a date 5 seconds in the past → `'just now'`;
  a date 2 minutes in the past → `'2m ago'` (construct the date relative to
  `Date.now()` so the test is time-independent).
- `escapeHtml`: `'<script>alert("x")</script>'` → all five characters
  escaped; `null` → `''`.
- `normalizeSize`: `'500'` → `'500MB'`; `'1.5GB'` → `'1.5GB'`; `''` → `''`.
- `debounce`: calling the debounced fn 3 times within the delay executes the
  wrapped fn once (use `vi.useFakeTimers()` + `vi.advanceTimersByTime`).
- `disabledReason`: disabled=true returns `{disabled: true, title: ..., ariaLabel: ...}`;
  disabled=false returns `{disabled: false, ...}`.
- `serverConnectionReason`: `'connected'` → `null`; `'disconnected'` →
  non-null reason object.
- `channelJoinedReason`: joined=true → `null`; joined=false → reason object.

**Verify**: `cd web && npm test` → all utils tests pass.

### Step 4: Write `web/src/lib/api.test.js`

Create `web/src/lib/api.test.js`:

1. **`api.request` happy path** — stub `globalThis.fetch` with
   `vi.fn().mockResolvedValue(new Response(JSON.stringify({ok: true}), {status: 200}))`
   (or a minimal object `{ok: true, status: 200, json: async () => ({...})}`);
   call `api.get('/servers')`; assert `fetch` was called with
   `/api/servers` and the result equals the payload.
2. **`api.request` error path** — fetch returns `{ok: false, status: 500,
   json: async () => ({error: {message: 'boom'}})}`; assert the promise
   rejects with `Error('boom')`.
3. **`api.request` 401** — fetch returns status 401; assert the promise
   rejects AND that `notifyAuthFailure` was invoked. `notifyAuthFailure` is
   imported from `./stores.js`; spy on it with
   `vi.spyOn(stores, 'notifyAuthFailure')` (import `* as stores from './stores.js'`).
   Note: `stores.js` reads `localStorage` at module load (`theme` store, line
   17) — jsdom provides `localStorage`, so this works; if module load fails,
   pre-seed `localStorage` in a `beforeAll`.
4. **`api.request` timeout** — fetch returns a promise that never resolves;
   call with `{timeoutMs: 10}`; assert rejection message contains
   `Request timeout` (use `vi.useFakeTimers()` + `vi.advanceTimersByTime(10)`
   or a real short timeout — prefer fake timers).
5. **`SSEClient` connects and dispatches** — define a fake EventSource class
   that records the URL and lets the test emit events:
   ```js
   class FakeEventSource {
     constructor(url) { this.url = url; FakeEventSource.instances.push(this); }
     addEventListener(type, cb) { (this.listeners[type] ||= []).push(cb); }
     close() {}
   }
   ```
   Assign `globalThis.EventSource = FakeEventSource` (save/restore in
   `afterEach`). Then:
   - `const c = new SSEClient(); c.connect();` → assert
     `FakeEventSource.instances[0].url === '/api/events'`.
   - Register `c.on('download_completed', cb)`, emit a
     `download_completed` event with JSON data via the fake's listeners, and
     assert `cb` received the parsed payload.
   - Call `c.disconnect()` and assert `connected === false`.
   - Note: `SSEClient.connect()` starts a heartbeat `setInterval` — call
     `c.disconnect()` at the end of every test to clear it, and
     `vi.useRealTimers()` in `afterEach`.

**Verify**: `cd web && npm test` → all api tests pass.

### Step 5: Write the component test

Create `web/src/components/ConnectionStatus.test.js`:

```js
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import ConnectionStatus from './ConnectionStatus.svelte';
import { sseStatus } from '../lib/stores.js';

describe('ConnectionStatus', () => {
  beforeEach(() => {
    sseStatus.set('disconnected');
  });

  it('renders Disconnected by default', () => {
    render(ConnectionStatus);
    expect(screen.getByText('Disconnected')).toBeTruthy();
  });

  it('renders Connected when sseStatus is connected', () => {
    sseStatus.set('connected');
    render(ConnectionStatus);
    expect(screen.getByText('Connected')).toBeTruthy();
  });

  it('renders Reconnecting... when sseStatus is reconnecting', () => {
    sseStatus.set('reconnecting');
    render(ConnectionStatus);
    expect(screen.getByText('Reconnecting...')).toBeTruthy();
  });
});
```

Note: `render` from `@testing-library/svelte` requires the Svelte plugin,
which is already active in `vite.config.js`. If the component fails to render
due to CSS/`var(--...)` references, that is fine — Svelte scopes styles; the
assertions only target text content.

**Verify**: `cd web && npm test` → all tests pass (utils + api + component).

### Step 6: Make CI run the frontend tests for real

In `.github/workflows/test.yml`, replace the step:

```yaml
      - name: Run frontend tests if available
        working-directory: ./web
        run: npm test 2>/dev/null || echo "No frontend tests script found, skipping..."
        continue-on-error: true
```

with:

```yaml
      - name: Run frontend tests
        working-directory: ./web
        run: npm test
```

**Verify**: re-read the file and confirm `continue-on-error: true` is gone
from that step and the fallback `|| echo` is gone. (CI will exercise it on
the next push; you cannot run GitHub Actions locally.)

### Step 7: Final verification

**Verify**:
- `cd web && npm test` → all pass
- `cd web && npm run check` → exit 0 (svelte-check typechecks the new test
  files; if it complains about `vitest` imports, ensure the explicit
  `import { describe, it, expect, vi } from 'vitest'` is present — do NOT
  enable globals)
- `cd web && npm run build` → exit 0
- `task check` → exit 0 (full repo: fmt + vet + tidy + Go tests + frontend)

## Test plan

- New test files: `web/src/lib/utils.test.js`, `web/src/lib/api.test.js`,
  `web/src/components/ConnectionStatus.test.js` — listed in Steps 3-5 with
  the cases to cover.
- Pattern: plain Vitest `describe/it/expect` with explicit imports; jsdom
  environment; fake timers for debounce/timeout; stubbed `fetch` and
  `EventSource` where the unit touches the browser API.
- No Go tests are affected.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `cd web && npm test` exits 0 with at least 3 test files and ≥ 25 tests passing
- [ ] `cd web && npm run check` exits 0
- [ ] `cd web && npm run build` exits 0
- [ ] `grep -n '"test"' web/package.json` shows `"test": "vitest run"`
- [ ] `grep -n 'continue-on-error' .github/workflows/test.yml` shows no match
- [ ] `git status` shows modifications only inside the in-scope files (package.json, vite.config.js, test.yml, three new test files)
- [ ] `docs/plans/README.md` status row updated to DONE

## STOP conditions

Stop and report back (do not improvise) if:

- `npm install` fails to resolve `vitest`/`@testing-library/svelte`/`jsdom`
  with the given versions — try the latest stable versions of those three
  packages and continue; if resolution still fails, STOP.
- `svelte-check` fails on the new test files in a way that requires changing
  `jsconfig.json` or production files — STOP and report (the plan assumed
  explicit imports are sufficient).
- A production file (`utils.js`, `api.js`, `stores.js`, `ConnectionStatus.svelte`)
  needs to change to make a test pass — STOP; the assertion is wrong, not
  the production code.
- `api.js` `SSEClient` internals differ materially from the excerpt (e.g.
  different constructor fields) — adapt the test to the real API surface and
  continue; if the differences are structural, STOP and report.

## Maintenance notes

- Keep test files under `web/src/` so `vite`/`vitest` share the same config
  and `svelte-check` typechecks them. Do not add `vitest.config.js` — the
  `test` key in `vite.config.js` is the single source.
- The `test` script uses `vitest run` (CI mode). For local watch mode use
  `npx vitest`.
- CI now fails on frontend test failures — a reviewer should treat a red
  `npm test` step as blocking, like the Go tests.
- Future components should follow the `ConnectionStatus.test.js` pattern
  (render + assert text) before they grow complex; the highest-value next
  targets are `Search.svelte` filtering and `Downloads.svelte` actions.