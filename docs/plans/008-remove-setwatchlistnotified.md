# Plan 008: Remove dead `SetWatchlistNotified` write path

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `docs/plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 2f576b3..HEAD -- internal/searchagg/watchlist.go internal/store/store.go internal/store/sqlite.go internal/store/sqlite_test.go internal/queue/manager_test.go internal/ircmanager/manager_test.go`
> If any of those files changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tech-debt
- **Planned at**: commit `2f576b3`, 2026-08-17

## Why this matters

`store.WatchlistStore.SetWatchlistNotified` writes the `last_notified_at`
column of the `watchlists` table, but **nothing ever reads that flag back**:
a repo-wide search shows the only callers are the write path in
`internal/searchagg/watchlist.go` and test/mock implementations. The flag is
dead state — it was meant to support "watchlist has new results that were not
yet notified", but the notification delivery that would consume it was never
built (the SSE `watchlist_new_results` event is a placeholder; see
`internal/searchagg/aggregator.go:262-271`). Keeping a write-only flag with no
consumer is misleading: future maintainers will assume it does something.

This plan removes the dead write path: the call site, the interface method,
the SQLite implementation, the dedicated test, and the three mock
implementations. The `last_notified_at` **column** and the
`Watchlist.LastNotifiedAt` **model field stay untouched** — they are part of
the initial schema, read by `ListWatchlists`/`GetWatchlist`/`GetEnabledWatchlists`
SELECTs, and serialized to the API/UI; removing them would require a schema
migration for zero benefit.

## Current state

Files in scope:

- `internal/searchagg/watchlist.go` — call site (lines 148-153).
- `internal/store/store.go` — interface method (line 95).
- `internal/store/sqlite.go` — implementation (lines 1074-1080).
- `internal/store/sqlite_test.go` — dedicated test (lines 1805-1821).
- `internal/searchagg/watchlist_test.go` — mock method (lines 322-326) and
  the `notifiedIDs` struct field (line 306).
- `internal/queue/manager_test.go` — mock method (line 361).
- `internal/ircmanager/manager_test.go` — mock method (line 352).

Current call site in `internal/searchagg/watchlist.go` (lines 148-153):

```go
	_ = a.store.SetWatchlistChecked(ctx, w.ID, fingerprint, resultsJSON)
	if wr.HasChanges && !w.AutoEnqueue {
		// Mark as needing notification
		a.log.Infof("[WATCHLIST_RUN] Marking watchlist as needing notification")
		_ = a.store.SetWatchlistNotified(ctx, w.ID)
	}
```

Current interface method in `internal/store/store.go` (line 95, inside the
`WatchlistStore` interface):

```go
	SetWatchlistNotified(ctx context.Context, id int64) error
```

Current implementation in `internal/store/sqlite.go` (lines 1074-1080):

```go
func (s *SQLiteStore) SetWatchlistNotified(ctx context.Context, id int64) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE watchlists SET last_notified_at=datetime('now') WHERE id=?`, id,
	)
	return err
}
```

Current test in `internal/store/sqlite_test.go` (lines 1805-1821):

```go
// SetWatchlistNotified
func TestSetWatchlistNotified(t *testing.T) {
	// ... creates a watchlist, calls SetWatchlistNotified, asserts LastNotifiedAt is set
}
```

Current mock in `internal/searchagg/watchlist_test.go` (lines 322-326):

```go
func (m *trackedWatchlistStore) SetWatchlistNotified(ctx context.Context, id int64) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.notifiedIDs = append(m.notifiedIDs, id)
	return nil
}
```

plus the struct field at line 306: `notifiedIDs    []int64` (verified: no test
asserts on `notifiedIDs` — it is write-only).

Current mocks in `internal/queue/manager_test.go:361` and
`internal/ircmanager/manager_test.go:352`:

```go
func (m *mockStore) SetWatchlistNotified(ctx context.Context, id int64) error { return nil }
```

Repo conventions: interfaces in `internal/store/store.go` are the focused
interfaces (see CLAUDE.md "Store Focused Interfaces"); mocks in test files
implement the full interface, so any interface method removal must be
mirrored in every mock.

## Commands you will need

| Purpose        | Command                              | Expected on success |
|----------------|--------------------------------------|---------------------|
| Build          | `go build ./...`                     | exit 0              |
| Tests          | `go test ./internal/store/... ./internal/searchagg/... ./internal/queue/... ./internal/ircmanager/...` | all pass |
| Vet            | `go vet ./...`                       | exit 0              |
| Format         | `gofmt -l internal/`                 | no output           |
| Full suite     | `task test`                          | all pass            |

## Scope

**In scope** (the only files you should modify):

- `internal/searchagg/watchlist.go`
- `internal/store/store.go`
- `internal/store/sqlite.go`
- `internal/store/sqlite_test.go`
- `internal/searchagg/watchlist_test.go`
- `internal/queue/manager_test.go`
- `internal/ircmanager/manager_test.go`

**Out of scope** (do NOT touch):

- `internal/store/schema.go` — the `last_notified_at` column stays (initial
  schema, no migration).
- `internal/store/models.go` — the `LastNotifiedAt` field stays.
- The SELECT statements in `internal/store/sqlite.go` that read
  `last_notified_at` (lines 1006, 1016, 1084) — they stay.
- `internal/store/backup.go` — it uses `ListWatchlists`, which is untouched.
- Any notification/SSE wiring — tracked separately (the SSE
  `watchlist_new_results` placeholder is a different finding, not addressed
  here).

## Git workflow

- Branch: `advisor/008-remove-setwatchlistnotified`
- One commit. Message style: short, lowercase (e.g.
  `remove dead SetWatchlistNotified path`).
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Remove the call site

In `internal/searchagg/watchlist.go`, replace lines 148-153:

```go
	_ = a.store.SetWatchlistChecked(ctx, w.ID, fingerprint, resultsJSON)
	if wr.HasChanges && !w.AutoEnqueue {
		// Mark as needing notification
		a.log.Infof("[WATCHLIST_RUN] Marking watchlist as needing notification")
		_ = a.store.SetWatchlistNotified(ctx, w.ID)
	}
```

with:

```go
	_ = a.store.SetWatchlistChecked(ctx, w.ID, fingerprint, resultsJSON)
```

**Verify**: `go build ./internal/searchagg/` → exit 0.

### Step 2: Remove the interface method

In `internal/store/store.go`, delete line 95:

```go
	SetWatchlistNotified(ctx context.Context, id int64) error
```

**Verify**: `go build ./internal/store/` → exit 0 (this will fail until Step 3
removes the implementation — expected; run both steps before judging).

### Step 3: Remove the SQLite implementation

In `internal/store/sqlite.go`, delete the whole `SetWatchlistNotified` function
(lines 1074-1080) including its trailing blank line.

**Verify**: `go build ./internal/store/` → exit 0.

### Step 4: Remove the dedicated store test

In `internal/store/sqlite_test.go`, delete `TestSetWatchlistNotified`
(lines 1805-1821, including the `// SetWatchlistNotified` comment line above
it). If the test shares helper code with other tests in the file, remove only
the test function and comment — do not touch shared helpers.

**Verify**: `go test ./internal/store/...` → all pass.

### Step 5: Remove the three mock implementations

- `internal/searchagg/watchlist_test.go` — delete the `SetWatchlistNotified`
  method (lines 322-326) **and** the unused `notifiedIDs []int64` struct field
  (line 306).
- `internal/queue/manager_test.go:361` — delete the mock method line.
- `internal/ircmanager/manager_test.go:352` — delete the mock method line.

**Verify**: `go test ./internal/searchagg/... ./internal/queue/... ./internal/ircmanager/...`
→ all pass.

### Step 6: Full verification

**Verify**:
- `go build ./...` → exit 0
- `go vet ./...` → exit 0
- `gofmt -l internal/` → no output
- `task test` → all pass
- `grep -rn "SetWatchlistNotified" --include="*.go" .` → no matches (the
  string must not appear anywhere in Go source)

## Test plan

- No new tests: this is pure dead-code removal. The existing tests already
  cover the remaining behavior (watchlists still get checked via
  `SetWatchlistChecked`, which is untouched).
- The regression risk is a compile error from a missed mock — the
  verification in Step 6 (`go build ./...` + `grep`) catches that
  mechanically.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -rn "SetWatchlistNotified" --include="*.go" .` returns no matches
- [ ] `go build ./...` exits 0
- [ ] `go vet ./...` exits 0
- [ ] `task test` exits 0
- [ ] `grep -n "last_notified_at" internal/store/sqlite.go` still shows the
      SELECT columns (lines ~1006, 1016, 1084 unchanged)
- [ ] `git status` shows modifications only inside the seven in-scope files
- [ ] `docs/plans/README.md` status row updated to DONE

## STOP conditions

Stop and report back (do not improvise) if:

- Any in-scope file does not match the "Current state" excerpts (drift).
- `grep -rn "SetWatchlistNotified"` finds a caller other than the call site,
  implementation, interface, test, and three mocks listed above — STOP; the
  blast radius is larger than planned.
- A test fails after removal for a reason other than a missed mock — STOP;
  do not fix unrelated failures.
- `notifiedIDs` is asserted anywhere in `watchlist_test.go` (verified absent
  at plan time; if present now, the field is used and must stay).

## Maintenance notes

- The `last_notified_at` column and `LastNotifiedAt` model field remain in
  place as dormant schema. If the SSE watchlist notification feature is ever
  built (the `notifyWatchlistResults` placeholder in
  `internal/searchagg/aggregator.go:262-271`), the column could be reused for
  "notified" tracking — at that point, re-add the method with a real consumer.
- A reviewer should confirm no API response shape changes: `LastNotifiedAt`
  is still serialized (`json:"last_notified_at,omitempty"`), so the JSON
  contract is unchanged.
- This removal is independent of Plan 009/010; it touches only Go code.