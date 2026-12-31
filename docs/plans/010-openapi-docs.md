# Plan 010: Add public REST API documentation (OpenAPI 3.0)

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `docs/plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 2f576b3..HEAD -- internal/api/router.go internal/api/api.go internal/api/openapi.yaml internal/api/openapi.go internal/api/openapi_test.go README.md`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `2f576b3`, 2026-08-17

## Why this matters

The server exposes 50+ REST endpoints (`internal/api/router.go`) but has no
public API reference: no OpenAPI spec, no Swagger UI, no `/api/docs` route.
External integrators and CLI-delegation users must reverse-engineer request
and response shapes from `router.go`, the Go handlers, or `web/src/lib/api.js`.
This plan adds a hand-written OpenAPI 3.0 spec (`internal/api/openapi.yaml`),
serves it at a public `GET /api/docs` endpoint (embedded into the binary via
`go:embed`, so it works with `CGO_ENABLED=0` and the single-binary Docker
image), validates it with a Go test, and links it from the README. No new
third-party runtime dependency is introduced.

## Current state

Files in scope:

- `internal/api/router.go` — full route table (read it; the endpoint
  inventory below is taken from it).
- `internal/api/api.go` — handler container (`API` struct), middleware
  (`RequireAdminToken` at lines 229-246), `writeJSON`/`writeError` helpers
  (lines 120-150) that define the JSON error envelope:
  ```go
  type ErrorResponse struct {
      Error struct {
          Code      string `json:"code"`
          Message   string `json:"message"`
          RequestID string `json:"request_id,omitempty"`
      } `json:"error"`
  }
  ```
- `internal/api/handlers_*.go` — read the handlers for each endpoint you
  document to get the exact request/response shapes.
- `internal/api/router.go` — the catch-all `r.Get("/*", a.handleFrontend)`
  is registered LAST; any new API route must be registered before it (inside
  `Router()`), which this plan does.
- `README.md` — has a "REST API Highlights" section; add a link to the spec.

Route inventory (from `internal/api/router.go`, all under `/api` unless
noted). **Public** (no auth):

| Method | Path | Handler to read |
|--------|------|-----------------|
| GET | /healthz | `handleHealthz` (handlers_system.go) |
| GET | /readyz | `handleReadyz` |
| GET | /version | `handleVersion` |
| GET | /servers | `handleListServers` (handlers_server.go) |
| POST | /servers | `handleConnectServer` |
| DELETE | /servers/{serverID} | `handleDisconnectServer` |
| DELETE | /servers/{serverID}/remove | `handleRemoveServer` |
| GET | /servers/{serverID}/channels | `handleListChannels` |
| POST | /servers/{serverID}/channels | `handleJoinChannel` |
| DELETE | /servers/{serverID}/channels/{channelName} | `handleLeaveChannel` |
| GET | /servers/{serverID}/channels/{channelName}/topic | `handleGetChannelTopic` |
| PATCH | /servers/{serverID}/channels/{channelName} | `handleUpdateChannel` |
| POST | /servers/{serverID}/channels/{channelName}/messages | `handleSendChannelMessage` |
| GET | /downloads | `handleListDownloads` (handlers_downloads.go) |
| POST | /downloads | `handleEnqueueDownload` |
| GET | /downloads/history | `handleDownloadHistory` |
| POST | /downloads/bulk | `handleBulkDownloads` |
| GET | /downloads/{downloadID} | `handleGetDownload` |
| DELETE | /downloads/{downloadID} | `handleRemoveDownload` |
| POST | /downloads/{downloadID}/pause | `handlePauseDownload` |
| POST | /downloads/{downloadID}/resume | `handleResumeDownload` |
| POST | /downloads/{downloadID}/retry | `handleRetryDownload` |
| PATCH | /downloads/{downloadID}/position | `handleSetDownloadPosition` |
| GET | /search | `handleSearch` (handlers_search.go) |
| GET | /search/providers | `handleGetProviders` |
| GET | /search/presets | `handleListPresets` |
| POST | /search/presets | `handleCreatePreset` |
| PUT | /search/presets/{presetID} | `handleUpdatePreset` |
| DELETE | /search/presets/{presetID} | `handleDeletePreset` |
| GET | /watchlists | `handleListWatchlists` |
| POST | /watchlists | `handleCreateWatchlist` |
| PUT | /watchlists/{watchlistID} | `handleUpdateWatchlist` |
| DELETE | /watchlists/{watchlistID} | `handleDeleteWatchlist` |
| POST | /watchlists/{watchlistID}/run | `handleRunWatchlist` |
| POST | /xdcc/parse | `handleParseXDCC` |
| GET | /stats | `handleStats` (handlers_system.go) |
| GET | /status | `handleStatus` |
| GET | /events | `handleEvents` (handlers_sse.go — SSE stream) |

**Protected** (require `X-Admin-Token` header — see `RequireAdminToken`,
api.go:229-246):

| Method | Path |
|--------|------|
| GET | /logs |
| DELETE | /downloads/history |
| GET | /config |
| PUT | /config |
| PATCH | /config/theme |
| PATCH | /search/providers/{providerName} |
| POST | /admin/export |
| POST | /admin/import |
| GET | /setup/status |
| POST | /setup/bootstrap |
| GET | /metrics |
| GET | /debug/goroutines |
| GET | /debug/goroutines/dump |
| GET | /debug/pprof* | (index, cmdline, profile, symbol, trace, wildcard) |

Repo conventions: JSON responses use `writeJSON` (error envelope above);
IDs in paths are int64; channel names are URL-escaped (`encodeURIComponent`
on the frontend). Config uses `gopkg.in/yaml.v3` (already a dependency —
usable in the validation test).

## Commands you will need

| Purpose          | Command                                      | Expected on success |
|------------------|----------------------------------------------|---------------------|
| Build            | `go build ./internal/api/`                   | exit 0              |
| Tests            | `go test ./internal/api/...`                 | all pass            |
| Vet              | `go vet ./internal/api/...`                  | exit 0              |
| Server build     | `task build:server`                          | exit 0              |
| YAML sanity      | `grep -c "^  /" internal/api/openapi.yaml`   | ≥ 40 (path entries) |
| Manual smoke     | `bin/xdcc-server &` then `curl -s http://localhost:8080/api/docs \| head -5` | first lines show `openapi: 3.0.x` |

## Scope

**In scope** (the only files you should modify):

- `internal/api/openapi.yaml` — new; the OpenAPI 3.0 spec.
- `internal/api/openapi.go` — new; embed + handler.
- `internal/api/router.go` — register `GET /api/docs`.
- `internal/api/openapi_test.go` — new; validation test.
- `README.md` — add a "REST API reference" link/section.

**Out of scope** (do NOT touch):

- `web/src/lib/api.js` and all handlers — the spec documents existing
  behavior; no API changes.
- Swagger UI / redoc / any HTML viewer — the plan only serves the raw YAML
  (a README note suggests `npx @redocly/cli preview-docs` for interactive
  browsing). Adding a viewer is a separate decision.
- `/debug/pprof` details — document them as a single parameterized path with
  a short description, not per-profile endpoints.
- The `/api/events` SSE endpoint's auth status — it is currently public; if
  Plan 004 lands, update the `security` block for that path then (note in
  Maintenance notes).

## Git workflow

- Branch: `advisor/010-openapi-docs`
- One commit per logical step is fine (spec → serving → tests → README), or
  one combined commit at the end.
- Message style: short, lowercase (e.g. `add openapi spec and /api/docs`).
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Write `internal/api/openapi.yaml`

Create `internal/api/openapi.yaml` (OpenAPI 3.0.3). Structure:

```yaml
openapi: 3.0.3
info:
  title: xdcc-server API
  version: "0.9.14"          # read .version at repo root
  description: >
    REST API for the xdcc-server XDCC download manager. All endpoints return
    JSON. Errors use the envelope {"error": {"code", "message", "request_id"?}}.
    Protected endpoints require the X-Admin-Token header.
servers:
  - url: http://localhost:8080
security: []
tags:
  - name: System
  - name: Servers
  - name: Downloads
  - name: Search
  - name: Presets
  - name: Watchlists
  - name: XDCC
  - name: Admin
paths:
  # ... see below ...
components:
  securitySchemes:
    adminToken:
      type: apiKey
      in: header
      name: X-Admin-Token
      description: Admin token (config security.admin_token or auto-generated at startup).
  schemas:
    ErrorResponse:
      type: object
      properties:
        error:
          type: object
          properties:
            code:    { type: string }
            message: { type: string }
            request_id: { type: string }
    # Add schemas for the main entities as you document them:
    # Server, Channel, Download, SearchResult, Pack, Preset, Watchlist, Stats, Status.
```

**Path entries** — document ALL routes in the inventory table above. For
each path provide: `summary`, `tags`, `parameters` (path/query), `requestBody`
(where applicable), `responses` (200/201/204, 400, 401 for protected, 404,
500 — use the standard `ErrorResponse` schema for error bodies). Three fully
worked examples to match (adapt exact shapes from the handlers):

1. `GET /healthz` (handlers_system.go `handleHealthz`):
   ```yaml
   /healthz:
     get:
       tags: [System]
       summary: Liveness probe
       responses:
         "200":
           description: Server is alive
           content:
             application/json:
               schema:
                 type: object
                 properties:
                   status: { type: string, example: ok }
   ```

2. `GET /servers` (handlers_server.go `handleListServers` — returns an array
   of `serverResponse` = `ServerRecord` + `channel_count`, `uptime_seconds`):
   ```yaml
   /servers:
     get:
       tags: [Servers]
       summary: List IRC servers with live status
       responses:
         "200":
           description: List of servers
           content:
             application/json:
               schema:
                 type: array
                 items: { $ref: "#/components/schemas/Server" }
   ```
   Read `store.ServerRecord` (internal/store/models.go) for the `Server`
   schema fields, and the handler for the two derived fields.

3. `GET /search` (handlers_search.go `handleSearch` — query params `q`,
   `prefix`, `bot`, `ext`, `compact`, `min_size`, `max_size`, `video_only`,
   `audio_only`, `books_only`, `zip_only`, `providers`, `page`, `pageSize`):
   ```yaml
   /search:
     get:
       tags: [Search]
       summary: Aggregated multi-provider search
       parameters:
         - { name: q, in: query, required: true, schema: { type: string } }
         - { name: page, in: query, schema: { type: integer, default: 1 } }
         - { name: pageSize, in: query, schema: { type: integer, default: 50, maximum: 200 } }
         # ... remaining params per the handler's query parsing ...
       responses:
         "200":
           description: Search results (packs, providers, provenance, totals)
           content:
             application/json:
               schema: { $ref: "#/components/schemas/SearchResult" }
   ```
   Read `SearchResult` in internal/searchagg/aggregator.go for the schema.

**Protected paths**: add `security: [{ adminToken: [] }]` to each protected
path's operations (the `/logs`, `/config`, `/admin/*`, `/setup/*`,
`/metrics`, `/debug/*` routes).

**SSE**: `GET /events` — document as `text/event-stream` response with a
description of the event types (list them: `server_connected`,
`download_progress`, `log_entry`, etc. — see `internal/sse/events.go`).

**Effort control**: you do not need to perfectly model every nested field of
every schema — document the fields that the handlers actually serialize,
focusing on the ones the frontend/CLI consume. Precision matters most for:
`Server`, `Channel`, `Download` (statuses: queued/downloading/paused/
completed/failed/skipped_existing), `SearchResult` (packs/providers/
provenance/total/page/pageSize), `Preset`, `Watchlist`, `Stats`, `Status`,
and the `ErrorResponse` envelope.

**Verify**: `grep -c "^  /" internal/api/openapi.yaml` → ≥ 40;
`grep -c "adminToken" internal/api/openapi.yaml` → ≥ 1 (protected paths);
`grep -n '^openapi:' internal/api/openapi.yaml` → `openapi: 3.0.3`.

### Step 2: Serve the spec at `GET /api/docs`

Create `internal/api/openapi.go`:

```go
package api

import (
	_ "embed"
	"net/http"
)

//go:embed openapi.yaml
var openAPISpec []byte

// handleOpenAPI serves the OpenAPI 3.0 specification of the REST API.
// Public by design: the spec contains no secrets, only endpoint shapes.
func (a *API) handleOpenAPI(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/yaml; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	_, _ = w.Write(openAPISpec)
}
```

In `internal/api/router.go`, register the route **before** the frontend
catch-all `r.Get("/*", a.handleFrontend)` — add it next to the other public
system routes (e.g. right after `r.Get("/api/status", a.handleStatus)`):

```go
	// OpenAPI spec (public)
	r.Get("/api/docs", a.handleOpenAPI) // GET /api/docs
```

**Verify**: `go build ./internal/api/` → exit 0;
`grep -n '"/api/docs"' internal/api/router.go` → exactly one match, before
the `r.Get("/*", ...)` line.

### Step 3: Add the validation test

Create `internal/api/openapi_test.go`:

```go
package api

import (
	"testing"

	"gopkg.in/yaml.v3"
)

// TestOpenAPISpec_ValidYAML parses the embedded spec to guarantee it is
// well-formed YAML with the expected top-level structure. This catches
// syntax errors in the spec at CI time, before users hit /api/docs.
func TestOpenAPISpec_ValidYAML(t *testing.T) {
	var doc map[string]interface{}
	if err := yaml.Unmarshal(openAPISpec, &doc); err != nil {
		t.Fatalf("openapi.yaml is not valid YAML: %v", err)
	}
	if doc["openapi"] == nil {
		t.Fatal("missing top-level 'openapi' version field")
	}
	paths, ok := doc["paths"].(map[string]interface{})
	if !ok || len(paths) == 0 {
		t.Fatal("missing or empty 'paths' section")
	}
	if len(paths) < 40 {
		t.Errorf("expected >= 40 documented paths, got %d", len(paths))
	}
	// Every documented path must have at least one operation with responses.
	for p, raw := range paths {
		ops, ok := raw.(map[string]interface{})
		if !ok {
			t.Errorf("path %s is not an object", p)
			continue
		}
		foundOp := false
		for _, method := range []string{"get", "post", "put", "patch", "delete"} {
			if op, ok := ops[method].(map[string]interface{}); ok {
				foundOp = true
				if op["responses"] == nil {
					t.Errorf("operation %s %s is missing 'responses'", method, p)
				}
			}
		}
		if !foundOp {
			t.Errorf("path %s has no HTTP operations", p)
		}
	}
}
```

**Verify**: `go test -run TestOpenAPISpec_ValidYAML ./internal/api/` → PASS.

### Step 4: Link the spec from the README

In `README.md`, in the "REST API Highlights" section (search for
"Health and readiness probes"), add a bullet:

```markdown
- Machine-readable API reference (OpenAPI 3.0): `GET /api/docs` (YAML).
  Browse it interactively with `npx @redocly/cli preview-docs internal/api/openapi.yaml`.
```

**Verify**: `grep -n "/api/docs" README.md` → at least one match.

### Step 5: Full verification

**Verify**:
- `go test ./internal/api/...` → all pass (including the new test)
- `go vet ./internal/api/...` → exit 0
- `task build:server` → exit 0
- Manual smoke: `bin/xdcc-server &` → `curl -s http://localhost:8080/api/docs | head -3`
  shows `openapi: 3.0.3`; `curl -s -o /dev/null -w "%{http_code}" http://localhost:8080/api/docs`
  → `200`. Kill the server afterwards.
- `task test` → all pass

## Test plan

- New test: `TestOpenAPISpec_ValidYAML` (Step 3) — YAML parses, `openapi`
  version present, ≥ 40 paths, every path has an operation with `responses`.
- No other tests are affected: the change is additive (new route + new file).

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `go test ./internal/api/...` exits 0, including `TestOpenAPISpec_ValidYAML`
- [ ] `grep -c "^  /" internal/api/openapi.yaml` ≥ 40
- [ ] `grep -n '"/api/docs"' internal/api/router.go` shows exactly one match, before the frontend catch-all
- [ ] `grep -n "/api/docs" README.md` shows at least one match
- [ ] `task build:server` exits 0
- [ ] `git status` shows modifications only inside: `internal/api/openapi.yaml`,
      `internal/api/openapi.go`, `internal/api/router.go`,
      `internal/api/openapi_test.go`, `README.md`
- [ ] `docs/plans/README.md` status row updated to DONE

## STOP conditions

Stop and report back (do not improvise) if:

- The route table in `internal/api/router.go` differs from the inventory
  above (new endpoints exist, endpoints moved between public/protected) —
  STOP and report; the spec must match the real router.
- A handler's response shape is radically different from the envelope
  described (e.g. no `error` object in errors) — STOP and report; the
  spec's shared schemas would be wrong.
- `go:embed` fails because the file is outside `internal/api/` — the file
  MUST live in `internal/api/` (embed cannot cross package directories).
- The `yaml.v3` import is not available in `internal/api` — it is a direct
  dependency of the module (`go.mod`), so this should not happen; if it
  does, STOP and report.
- An existing API test fails after adding the route — STOP; do not fix
  unrelated failures.

## Maintenance notes

- The spec is hand-written and will drift from the router as endpoints
  change. Keep it in sync: when adding/removing a route in `router.go`,
  update `openapi.yaml` in the same change. The `TestOpenAPISpec_ValidYAML`
  test only catches structural breakage, not drift — a reviewer should spot
  check route coverage against `router.go`.
- If Plan 004 (SSE auth) lands, add `security: [{ adminToken: [] }]` to the
  `/events` path and update its description.
- The `info.version` field should track `.version` on each release; it is
  informational only.
- Serving the raw YAML is intentionally minimal. If interactive docs are
  wanted later, a CDN-hosted Swagger UI static page can be added without
  changing the spec.