# Plan 007: Use `entities.ResolveChannel` in watchlist auto-enqueue instead of hardcoded `#xdcc`

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `docs/plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 2f576b3..HEAD -- internal/searchagg/watchlist.go internal/searchagg/watchlist_test.go`
> If any of those files changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `2f576b3`, 2026-08-17

## Why this matters

`Aggregator.enqueueNewPacks` (the watchlist auto-enqueue path) always sets the
download channel to the hardcoded string `"#xdcc"` regardless of the bot. The
rest of the codebase already has a canonical channel resolver for known bot
families — `entities.ResolveChannel` (`internal/entities/parse.go:157-166`),
which maps `TLT*` bots to `#tlt@XDCC|Bots|Channel` and `WeC*` bots to
`#WeC@XDCC`. The CLI tools use it; the server-side watchlist path does not.

Concrete costs of the current behavior:

1. **Wrong slot key in the queue** — `queue.slotKey` (`internal/queue/manager.go:26-38`)
   keys on `server|channel`; every watchlist-enqueued download on the same
   server serializes on the fake `#xdcc` slot even when the bots serve from
   different real channels, needlessly limiting parallelism.
2. **Wrong fallback channel** — the downloader passes the record's channel as
   the WHOIS fallback (`internal/queue/worker.go:314`). For TLT/WeC bots the
   correct channel is known and should be used directly; `#xdcc` is often
   wrong, so downloads from those bots may fail when WHOIS finds nothing.

The fix: resolve the channel via `entities.ResolveChannel(p.Bot)`; when it
returns `""` (unknown bot family), leave the channel **empty** so the
downloader discovers the real channel via WHOIS (the documented behavior —
see `internal/ircmanager/manager.go` `DownloadPack` comment: "Performs WHOIS
to discover the bot's channel(s) if channel is empty") and the queue slot key
falls back to the bot-name discriminator (see `slotKey` comment in
`internal/queue/manager.go:20-25`). This matches exactly what the CLI
(`xdcc-dl`, `xdcc-browse`) does.

## Current state

Files in scope:

- `internal/searchagg/watchlist.go` — `enqueueNewPacks` (lines 305-333).
- `internal/searchagg/watchlist_test.go` — the `trackedWatchlistStore` mock
  (lines 301-330) and existing test helpers (`newTestAggregator` at line 545,
  `mkPackWithBot` used at line 270).

Current `enqueueNewPacks` (lines 305-333):

```go
// enqueueNewPacks automatically enqueues packs from a watchlist result.
func (a *Aggregator) enqueueNewPacks(ctx context.Context, packs []*entities.XDCCPack) (int, error) {
	enqueued := 0
	for _, p := range packs {
		// Build a pack message
		packMsg := fmt.Sprintf("xdcc send #%d", p.PackNumber)

		// Determine channel from the server (use a default for now)
		channel := "#xdcc"
		if p.Server.Address != "" {
			channel = "#xdcc" // Most XDCC channels are #xdcc
		}

		// Create download record
		d := store.DownloadRecord{
			PackMessage:   packMsg,
			Bot:           p.Bot,
			ServerAddress: p.Server.Address,
			Channel:       channel,
			Filename:      p.GetFilename(),
			FileSize:      p.GetSize(),
			Priority:      100,
		}

		_, err := a.store.EnqueueDownload(ctx, d)
		if err != nil {
			// Skip duplicates and other errors
			continue
		}
		enqueued++
	}
	return enqueued, nil
}
```

Reference (read-only, already exists — do NOT modify): `entities.ResolveChannel`
in `internal/entities/parse.go:157-166`:

```go
func ResolveChannel(bot string) string {
	switch {
	case strings.HasPrefix(bot, "TLT"):
		return "#tlt@XDCC|Bots|Channel"
	case strings.HasPrefix(bot, "WeC"):
		return "#WeC@XDCC"
	default:
		return ""
	}
}
```

`entities` is already imported in `internal/searchagg/watchlist.go` (it uses
`entities.XDCCPack`), so no import changes are needed.

The mock `trackedWatchlistStore` (watchlist_test.go:301-330) currently has:

```go
type trackedWatchlistStore struct {
	mu             sync.Mutex
	enabledWLSets  []store.Watchlist
	checkedCalls   []int64 // IDs passed to SetWatchlistChecked
	getWLCallCount int
	notifiedIDs    []int64
}
```

and its `EnqueueDownload` (line 383):

```go
func (m *trackedWatchlistStore) EnqueueDownload(ctx context.Context, d store.DownloadRecord) (int64, error) {
	return 0, nil
}
```

Repo conventions: tests live next to the code as `*_test.go` in the same
package; existing watchlist tests use a `trackedWatchlistStore` mock plus the
`newTestAggregator(ms)` helper (line 545). Match that style.

## Commands you will need

| Purpose        | Command                                      | Expected on success |
|----------------|----------------------------------------------|---------------------|
| Tests          | `go test ./internal/searchagg/...`           | all pass            |
| Race tests     | `go test -race ./internal/searchagg`         | no races            |
| Vet            | `go vet ./internal/searchagg/`               | exit 0              |
| Format         | `gofmt -l internal/searchagg/`               | no output           |
| Full suite     | `task test`                                  | all pass            |

## Scope

**In scope** (the only files you should modify):

- `internal/searchagg/watchlist.go` — the `enqueueNewPacks` channel line.
- `internal/searchagg/watchlist_test.go` — extend the `trackedWatchlistStore`
  mock to record enqueued records, add a new test.

**Out of scope** (do NOT touch):

- `internal/entities/parse.go` — `ResolveChannel` already exists; read-only.
- The CLI tools (`cmd/xdcc-dl`, `cmd/xdcc-browse`) — they already use
  `ResolveChannel` correctly.
- `internal/queue/` — slot-key and WHOIS behavior are correct as-is; this
  plan only changes what channel value the queue receives.
- Any other watchlist behavior (fingerprinting, dedup, notifications).

## Git workflow

- Branch: `advisor/007-watchlist-enqueue-channel`
- One commit. Message style: short, lowercase, matching recent history
  (e.g. `use ResolveChannel for watchlist auto-enqueue`).
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Replace the hardcoded channel with `entities.ResolveChannel`

In `internal/searchagg/watchlist.go`, inside `enqueueNewPacks`, replace the
two-line block:

```go
		// Determine channel from the server (use a default for now)
		channel := "#xdcc"
		if p.Server.Address != "" {
			channel = "#xdcc" // Most XDCC channels are #xdcc
		}
```

with:

```go
		// Resolve the canonical channel for known bot families (TLT → #tlt@XDCC|Bots|Channel,
		// WeC → #WeC@XDCC) using the same helper the CLI tools use. Unknown bots get an
		// empty channel: the downloader discovers the real channel via WHOIS, and the queue
		// slot key falls back to the bot name so different bots are not serialized on a fake
		// "#xdcc" slot.
		channel := entities.ResolveChannel(p.Bot)
```

**Verify**: `go build ./internal/searchagg/` → exit 0;
`gofmt -l internal/searchagg/` → no output.

### Step 2: Extend the mock to record enqueued records

In `internal/searchagg/watchlist_test.go`, in the `trackedWatchlistStore`
struct (line 301-310), add a field:

```go
	enqueuedRecords []store.DownloadRecord // records passed to EnqueueDownload
```

Replace the `EnqueueDownload` stub (line 383) with:

```go
func (m *trackedWatchlistStore) EnqueueDownload(ctx context.Context, d store.DownloadRecord) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.enqueuedRecords = append(m.enqueuedRecords, d)
	return int64(len(m.enqueuedRecords)), nil
}
```

**Verify**: `go build ./internal/searchagg/` → exit 0.

### Step 3: Add the regression test

In `internal/searchagg/watchlist_test.go`, add a new test after
`TestRunWatchlist_NotifyEnabledNoNewPacks` (ends around line 660). The
`mkPackWithBot` helper is defined in `internal/searchagg/filters_test.go:19`
(same package) with signature
`func mkPackWithBot(filename string, size int64, bot string, packNum int) *entities.XDCCPack`
— use it to build the packs:

```go
func TestEnqueueNewPacks_ChannelResolution(t *testing.T) {
	ms := &trackedWatchlistStore{}
	agg := newTestAggregator(ms)

	packs := []*entities.XDCCPack{
		mkPackWithBot("a.mkv", 100, "TLT-SOME-BOT", 1),
		mkPackWithBot("b.mkv", 100, "WeC|OTHER-BOT", 2),
		mkPackWithBot("c.mkv", 100, "UnknownBot", 3),
	}

	n, err := agg.enqueueNewPacks(context.Background(), packs)
	if err != nil {
		t.Fatalf("enqueueNewPacks: %v", err)
	}
	if n != 3 {
		t.Fatalf("expected 3 enqueued, got %d", n)
	}

	ms.mu.Lock()
	defer ms.mu.Unlock()
	want := []struct{ bot, channel string }{
		{"TLT-SOME-BOT", "#tlt@XDCC|Bots|Channel"},
		{"WeC|OTHER-BOT", "#WeC@XDCC"},
		{"UnknownBot", ""}, // empty → WHOIS discovery + bot-name slot key
	}
	if len(ms.enqueuedRecords) != len(want) {
		t.Fatalf("expected %d enqueue calls, got %d", len(want), len(ms.enqueuedRecords))
	}
	for i, w := range want {
		got := ms.enqueuedRecords[i]
		if got.Bot != w.bot {
			t.Errorf("record %d: bot = %q, want %q", i, got.Bot, w.bot)
		}
		if got.Channel != w.channel {
			t.Errorf("record %d (%s): channel = %q, want %q", i, got.Bot, got.Channel, w.channel)
		}
	}
}
```

Notes:
- The test file is in the same package as `enqueueNewPacks` (package
  `searchagg`), so calling the unexported method is fine.
- `entities` is already imported in the test file (it uses `entities.XDCCPack`
  elsewhere, e.g. line 270 area) — verify and add the import only if missing.

**Verify**: `go test -run TestEnqueueNewPacks_ChannelResolution ./internal/searchagg`
→ PASS.

### Step 4: Run the full package suite and race detector

**Verify**: `go test ./internal/searchagg/...` → all pass;
`go test -race ./internal/searchagg` → all pass, no races;
`go vet ./internal/searchagg/` → exit 0.

## Test plan

- **New test**: `TestEnqueueNewPacks_ChannelResolution` (Step 3) — covers the
  three branches: TLT bot → canonical channel, WeC bot → canonical channel,
  unknown bot → empty channel.
- **Existing tests**: all `internal/searchagg` tests must continue to pass.
  Note: existing watchlist tests use `AutoEnqueue: false` fixtures (e.g.
  lines 609, 644), so they do not exercise `enqueueNewPacks`; no fixture
  updates are expected. If one does fail, fix the fixture, not the behavior.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "channel := \"#xdcc\"" internal/searchagg/watchlist.go` returns no matches
- [ ] `grep -n "entities.ResolveChannel(p.Bot)" internal/searchagg/watchlist.go` returns exactly one match
- [ ] `go test ./internal/searchagg/...` exits 0, including `TestEnqueueNewPacks_ChannelResolution`
- [ ] `go test -race ./internal/searchagg` exits 0
- [ ] `task test` exits 0 (no regressions elsewhere)
- [ ] `git status` shows modifications only inside `internal/searchagg/`
- [ ] `docs/plans/README.md` status row updated to DONE

## STOP conditions

Stop and report back (do not improvise) if:

- `enqueueNewPacks` or the `trackedWatchlistStore` mock do not match the
  "Current state" excerpts (drift).
- `entities.ResolveChannel` does not exist or has a different signature.
- An existing test fails because it relied on the `#xdcc` channel value —
  STOP and report; behavior change is intended but the fixture impact was
  expected to be zero.
- The test file is in a different package than `searchagg` (then
  `enqueueNewPacks` is not directly callable) — STOP and report.

## Maintenance notes

- If a future change adds more known bot families, extend
  `entities.ResolveChannel` (single source of truth) — this plan's call site
  needs no further changes.
- The empty-channel case relies on two existing behaviors: WHOIS discovery in
  the downloader and the bot-name slot discriminator in `queue.slotKey`. If
  either changes, revisit this call site.
- Watchlist auto-enqueued downloads now behave like CLI downloads (same
  channel resolution). This is the intended parity; a reviewer should confirm
  no UI or queue logic assumed a non-empty channel.