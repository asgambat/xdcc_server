# Plan 011: GUI backlog — suggerimenti di funzionalità e bug emersi dall'analisi frontend

> **Executor instructions**: questo piano non è un singolo task, ma un
> **backlog prioritizzato** di 16 item indipendenti emersi dall'analisi
> completa della GUI (`web/src/**`). Esegui ogni item come unità separata
> (si possono completare in ordine di priorità o in parallelo in worktree
> separati, ma MAI più di un item alla volta in un unico worktree — le
> modifiche toccano file sovrapposti come `web/src/components/Search.svelte`).
> Per ogni item: applica lo scope, esegui le verifiche e aggiorna la riga
> dello status nella sezione "Backlog" in fondo a questo file.
>
> **Drift check (run first)**: `git diff --stat 2f576b3..HEAD -- web/src`
> Se i file in scope di un item sono cambiati rispetto agli excerpt qui
> sotto, confronta con il codice live prima di procedere; su mismatch,
> tratta come STOP condition.

## Status

- **Priority**: P2
- **Effort**: L (cumulativo: 10×S + 4×M + 2×L)
- **Risk**: LOW
- **Depends on**: none
- **Category**: direction / feature / bug
- **Planned at**: commit `2f576b3`, 2026-08-17
- **Issue**: — (backlog interno, non pubblicato)

## Why this matters

L'analisi della GUI (`web/src/App.svelte`, `lib/{stores,api,utils}.js`, tutti
i 15 componenti in `web/src/components/`) ha prodotto 16 migliorie concrete
a basso rischio, tutte implementabili solo con modifiche frontend (nessuna
richiede API backend nuove, tranne l'item GUI-9 che è un fix backend).
Quattro di questi item sono **bug veri** (PWA offline non funzionante,
notifica watchlist morta, stringhe miste IT/EN, gap UX nel modal manual
download). Il backlog è salvato qui perché l'utente possa scegliere cosa
eseguire e quando, senza perdere il lavoro di analisi.

## Current state (verificato a 2f576b3)

- **PWA**: `web/public/sw.js` è un service worker *minimo* — nessun
  `cache.addAll` all'install e nessun `cache.put` nel fetch handler:
  la cache non viene MAI popolata. Offline ⇒ `new Response('Offline', 503)`.
  `web/public/manifest.json` esiste con icon-192/512.
- **Notifiche watchlist**: `web/src/App.svelte` (≈riga 230) registra un
  handler SSE per `watchlist_new_results` → `showNotification('Watchlist:
  New Results', ...)`, ma il backend non emette mai l'evento
  (`internal/searchagg/aggregator.go:262-271` è un placeholder che logga
  soltanto). Già documentato in `README.md` dei piani (nota interazione
  piano 008).
- **Stringhe miste**: `web/src/components/Dashboard.svelte:245` ("media
  storica"), `web/src/components/Downloads.svelte:373` ("Avvia una ricerca
  per trovare qualcosa da scaricare") — resto della UI in inglese.
- **Search.svelte**: filtri client-side per name/bot/server esistono;
  la colonna `channel` è sortabile ma NON ha filtro. Store `searchResults`
  contiene `packs` con `{ filename, bot, channel, size, server, pack_number }`.
- **Downloads.svelte**: tab History ha filtri + selezione + delete bulk,
  ma nessun retry bulk; la tabella mostra status ma non `error_message`
  (presente nel modello download, vedi `internal/store/models.go`).
- **Logs.svelte**: filtro solo testuale su `message`+`level`; nessun
  filtro per livello.
- **Modal manual download** (`Downloads.svelte`): `manualServers` è
  popolato da `ServersAPI.list()` filtrato su `status === 'connected'`,
  ma lo stato non viene rivalidato alla submit: se il server si
  disconnette dopo l'apertura del modal, `enqueue` fallisce con errore
  poco chiaro.
- **History API** (per l'item "già scaricato"): `DownloadsAPI.history(page,
  pageSize, filters)` esiste; response `{ downloads, total, page, pageSize }`
  con `downloads[].filename`.
- **Notifiche browser**: mappa hardcoded in `App.svelte` `notifyMap`
  (download_completed/failed, disk_space_low, watchlist_new_results).

## Scope

### GUI-1 (S) — Badge "già scaricato" nei risultati di ricerca

- **File**: `web/src/components/Search.svelte` (+ eventualmente
  `web/src/lib/utils.js`)
- **Cosa**: al mount (o al primo caricamento risultati), fetch una pagina
  ampia di history (`DownloadsAPI.history(1, 500)`), costruisci un `Set`
  di filename già scaricati, e per ogni riga risultati mostra un badge
  "✅" (colonna Actions o accanto al filename) se `packs[].filename` è
  nel set. Client-side puro, nessuna API nuova.
- **Nota**: usare `packs[].filename` esatto; per robustezza confrontare
  case-insensitive.
- **Verifica**: `cd web && npm test && npm run check` → 0 errori; smoke
  manuale: dopo un download completato, la ricerca dello stesso file
  mostra il badge.

### GUI-2 (S) — Filtro per canale nei risultati di ricerca

- **File**: `web/src/components/Search.svelte`
- **Cosa**: aggiungere `filterChannel` accanto a `filterName/filterBot/
  filterServer` (derived `sortedPacks`), input "Filter by channel..." nel
  filter-bar, inclusione in `activeFilterCount` e `clearFilters()`.
- **Verifica**: `cd web && npm test && npm run check`; smoke: risultati
  filtrabili per canale.

### GUI-3 (S) — Chips di livello nei Logs

- **File**: `web/src/components/Logs.svelte`
- **Cosa**: array `levelFilter` (default `['DEBUG','INFO','WARN','ERROR']`)
  con bottoni toggle (stile `status-toggles` di Downloads.svelte);
  `displayedLogs` filtra per livello + testo. Badge contatore opzionale.
- **Verifica**: `cd web && npm test && npm run check`.

### GUI-4 (S) — Bulk retry dalla History

- **File**: `web/src/components/Downloads.svelte`
- **Cosa**: quando `selectedHistoryIDs.size > 0`, oltre a "Delete" aggiungi
  bottone "🔄 Retry" che chiama `DownloadsAPI.bulk(ids, 'retry')` (verifica
  che l'endpoint `/downloads/bulk` supporti `retry` — altrimenti loop su
  `retryDownload(id)`); toast con esito, poi reload pagina.
- **Verifica**: `cd web && npm test && npm run check`.

### GUI-5 (S) — Colonna/tooltip errore nei download falliti (History)

- **File**: `web/src/components/Downloads.svelte`
- **Cosa**: aggiungere colonna "Error" (o tooltip `title` sulla cella
  status) mostrando `d.error_message` per i falliti; verifica che
  `history` response includa `error_message` (in `internal/store/models.go`
  c'è il campo; se non serializzato, aggiungerlo al JSON tag — verificare
  prima in `internal/api/handlers_downloads.go`).
- **Verifica**: `cd web && npm test && npm run check`; `go build ./...`.

### GUI-6 (S) — Unificare le stringhe in inglese

- **File**: `web/src/components/Dashboard.svelte:245`, `web/src/components/Downloads.svelte:373` (+ grep `grep -rn "à\|è\|storica\|Avvia" web/src/components/`)
- **Cosa**: tradurre in inglese ("live" / "historical average";
  "Start a search to find something to download").
- **Verifica**: `grep` di conferma; `cd web && npm test && npm run check`.

### GUI-7 (M) — Selezione multipla nei risultati di ricerca + download batch

- **File**: `web/src/components/Search.svelte` (stato `selectedPacks`
  Set, checkbox per riga, header select-all, barra azioni con contatore,
  bottone "⬇️ Download N selezionati" → loop su `downloadPack(pack)` con
  toast di esito; attenzione alla modalità compact mode).
- **Verifica**: `cd web && npm test && npm run check`; smoke con 2+ pack
  selezionati → 2 enqueue.

### GUI-8 (S) — Toggle "Escludi già scaricati" in Search

- **File**: `web/src/components/Search.svelte`
- **Cosa**: checkbox accanto agli altri toggle (Compact/HQ/Prefix) che
  filtra `sortedPacks` escludendo i filename nel set di GUI-1. Se GUI-1
  non è ancora eseguito, estrarre il fetch history in un helper condiviso
  nel componente.
- **Verifica**: `cd web && npm test && npm run check`.

### GUI-9 (M) — Fix evento SSE `watchlist_new_results` (bug)

- **File**: `internal/searchagg/aggregator.go` (sostituire il placeholder
  `notifyWatchlistResults` righe ~262-271 con emissione reale via pubsub →
  bridge → SSE), `internal/searchagg/watchlist.go` (usare il campo
  `last_notified_at` che il piano 008 mantiene come write path per evitare
  notifiche ripetute — NOTA: se il piano 008 è già stato eseguito, questo
  item ne ripristina il consumer, come previsto dalle sue maintenance
  notes), `internal/sse/events.go` (già definito `EventWatchlistNewResults`)
- **Cosa**: quando un run watchlist trova pack nuovi e `notify_enabled`,
  emettere l'evento con payload `{ watchlist_id, watchlist_name, count }`
  (shape già attesa dal frontend `App.svelte` notifyMap).
- **Verifica**: `go test ./internal/searchagg/... && go vet ./...`;
  smoke: run watchlist con nuovi risultati → notifica browser visibile
  (permesso concesso).

### GUI-10 (M) — Notifiche configurabili (eventi + suono)

- **File**: `web/src/App.svelte` (notifyMap → store persistito in
  localStorage, es. `xdcc-notify-preferences`), `web/src/lib/stores.js`
  (helper get/set), nuova sezione nella pagina Settings o modal.
- **Cosa**: toggle per evento (download_completed, download_failed,
  disk_space_low, watchlist_new_results) + toggle suono (Web Audio API
  beep breve, nessuna asset necessaria).
- **Verifica**: `cd web && npm test && npm run check`; smoke: disabilita
  "failed" → il fallimento non notifica.

### GUI-11 (S) — ETA globale della coda

- **File**: `web/src/components/Dashboard.svelte` (nuova card o sub-text
  nella card Download Speed)
- **Cosa**: `$derived` che somma i byte rimanenti dei download attivi e li
  divide per la somma delle velocità (fallback: `average_speed_bps`),
  formattato con `formatETA`.
- **Verifica**: `cd web && npm test && npm run check`; smoke con 2
  download attivi.

### GUI-12 (M) — Grafico storico downloads (7/30 giorni)

- **File**: `web/src/components/Dashboard.svelte` (nuova card, barre CSS
  pure, nessuna libreria)
- **Cosa**: fetch `DownloadsAPI.history(1, 500, { status_list:
  ['completed'] })`, bucket per giorno usando `completed_at`, barre
  verticali per gli ultimi 7 giorni (e 30 opzionale con toggle).
- **Verifica**: `cd web && npm test && npm run check`.

### GUI-13 (S) — PWA offline reale (bug)

- **File**: `web/public/sw.js`
- **Cosa**: nell'install: `cache.addAll(['/', '/index.html',
  '/manifest.json', '/icon-192.png', '/icon-512.png'])`; nel fetch:
  network-first con fallback cache e, su risposta OK, `cache.put`
  (stale-while-revalidate per gli asset). Escludere sempre
  `text/event-stream` (già fatto).
- **Verifica**: smoke manuale — caricare la UI, disconnettersi, ricaricare
  → la UI offline viene servita dalla cache (banner "Disconnected" atteso).

### GUI-14 (L) — Command palette (Ctrl+P)

- **File**: `web/src/App.svelte` (nuovo componente
  `web/src/components/CommandPalette.svelte`), `web/src/lib/stores.js`
  (eventuale store per azioni registrate)
- **Cosa**: palette con navigazione viste + azioni rapide (Pause All,
  Resume All, Stop All, Run watchlist, Cerca…) attivata da Ctrl+P, con
  filtro fuzzy semplice (case-insensitive includes).
- **Verifica**: `cd web && npm test && npm run check`; smoke: Ctrl+P →
  digita "pause" → Enter esegue.

### GUI-15 (M) — Drag & drop riordino coda

- **File**: `web/src/components/DownloadTable.svelte` + `web/src/components/Downloads.svelte`
- **Casa**: sostituire/a fianco di ↑↓: drag sulle righe queued/paused con
  `draggable` + `ondragover/ondrop` → su drop calcolare il nuovo `priority`
  e chiamare `DownloadsAPI.position` (riusare la logica di `moveUp/moveDown`).
- **Verifica**: `cd web && npm test && npm run check`.

### GUI-16 (L) — i18n completo

- **File**: `web/src/lib/i18n.js` (dizionario + `t()` store), tutti i
  componenti (sostituzione stringhe hardcoded), `web/src/lib/stores.js`
  (preferenza lingua in localStorage)
- **Cosa**: dizionari EN (default) + IT, selettore lingua in Settings.
  NON toccare stringhe tecniche (status API, nomi provider).
- **Verifica**: `cd web && npm test && npm run check`; smoke: switch
  lingua senza reload.

### Fuori scope (STOP — non implementare)

- Nuove API backend (tranne il minimo richiesto da GUI-5/GUI-9).
- Refactor di `stores.js` o `api.js` non richiesto dagli item.
- Tema/colori, layout, a11y oltre quanto richiesto dagli item.
- Qualsiasi item non elencato sopra, anche se "ovvio".

## STOP conditions

- Se un file in scope è cambiato rispetto agli excerpt (drift check),
  fermarsi e riportare.
- Se un item richiede un'API backend che NON esiste (es. bulk retry
  rifiutato da `/downloads/bulk`), fermarsi e riportare invece di
  aggirare con loop N+1 senza documentarlo.
- Se `svelte-check` o i test falliscono su un item e il fix non è
  ovvio entro ~15 minuti, fermarsi e riportare.
- Non eseguire più di un item per volta nello stesso worktree senza
  aggiornare lo status del precedente.

## Backlog & status

| # | Item | Effort | Files principali | Status |
|---|------|--------|------------------|--------|
| GUI-1 | Badge "già scaricato" nei risultati | S | `Search.svelte` | TODO |
| GUI-2 | Filtro per canale nei risultati | S | `Search.svelte` | DONE |
| GUI-3 | Chips di livello nei Logs | S | `Logs.svelte` | DONE |
| GUI-4 | Bulk retry dalla History | S | `Downloads.svelte` | DONE |
| GUI-5 | Colonna errore nei falliti (History) | S | `Downloads.svelte` | DONE |
| GUI-6 | Stringhe unificate in inglese | S | `Dashboard.svelte`, `Downloads.svelte` | DONE |
| GUI-7 | Multi-select risultati + download batch | M | `Search.svelte` | TODO |
| GUI-8 | Toggle "Escludi già scaricati" | S | `Search.svelte` | TODO |
| GUI-9 | Fix evento SSE `watchlist_new_results` (bug) | M | `internal/searchagg/aggregator.go`, `watchlist.go` | TODO |
| GUI-10 | Notifiche configurabili + suono | M | `App.svelte`, `stores.js`, `Settings.svelte` | TODO |
| GUI-11 | ETA globale della coda | S | `Dashboard.svelte` | TODO |
| GUI-12 | Grafico storico downloads | M | `Dashboard.svelte` | TODO |
| GUI-13 | PWA offline reale (bug) | S | `web/public/{sw.js,icon-192.png,icon-512.png}` | DONE |
| GUI-14 | Command palette (Ctrl+P) | L | `App.svelte`, nuovo `CommandPalette.svelte` | DONE |
| GUI-15 | Drag & drop riordino coda | M | `DownloadTable.svelte`, `Downloads.svelte` | DONE |
| GUI-16 | i18n completo (EN/IT) | L | `lib/i18n.js`, tutti i componenti | DONE |

## Verifica baseline

Ogni item riusa le stesse verifiche:

| Scopo | Comando | Atteso |
|-------|---------|--------|
| Test frontend | `cd web && npm test` | tutti PASS |
| Typecheck frontend | `cd web && npm run check` | 0 errori |
| Build frontend | `cd web && npm run build` | exit 0 |
| Check completo | `task check` | exit 0 (fmt+vet+tidy+test+frontend) |
| Smoke | server su `:8080` + UI in browser | comportamento item verificato |

## Maintenance notes

- **GUI-9** è l'unico item backend; è il consumer previsto per il campo
  `last_notified_at` che il piano 008 mantiene (leggi
  `docs/plans/008-remove-setwatchlistnotified.md` prima di eseguirlo).
- **GUI-1/GUI-8** condividono il fetch history: implementare il Set una
  sola volta (helper) per evitare duplicazione.
- **GUI-7** deve funzionare anche in compact mode (le righe compatte
  mostrano più pack aggregati) — verificare la shape in `compact` mode
  prima di scrivere il test.
- I test esistenti (`Search.test.js`, `Downloads.test.js`) coprono parte
  dei componenti toccati: ogni item che cambia comportamento visibile
  deve estendere o aggiungere un test, come da piano 009.
