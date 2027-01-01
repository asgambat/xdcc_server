<script>
  import { onMount, onDestroy, tick } from 'svelte';
  import { currentView, toasts, sseStatus, stats, status, version, config, downloads, servers, watchlists, downloadsBadge, watchlistsBadge, hasAdminToken, setAdminToken, getAdminToken, onAuthFailure, startTokenExpiryCheck, stopTokenExpiryCheck, theme, SYSTEM_VIEWS, addToast } from './lib/stores.js';
  import { sseClient, SystemAPI, DownloadsAPI, ServersAPI, WatchlistsAPI } from './lib/api.js';
  import { debounce, escapeHtml } from './lib/utils.js';
  import { t, lang, translate } from './lib/i18n.js';
  import { get } from 'svelte/store';
  import Sidebar from './components/Sidebar.svelte';
  import ConnectionStatus from './components/ConnectionStatus.svelte';
  import Toast from './components/Toast.svelte';
  import Modal from './components/Modal.svelte';
  import Dashboard from './components/Dashboard.svelte';
  import Servers from './components/Servers.svelte';
  import Downloads from './components/Downloads.svelte';
  import Search from './components/Search.svelte';
  import Presets from './components/Presets.svelte';
  import Watchlists from './components/Watchlists.svelte';
  import Providers from './components/Providers.svelte';
  import Settings from './components/Settings.svelte';
  import Logs from './components/Logs.svelte';
  import CommandPalette from './components/CommandPalette.svelte';

  let sidebarOpen = $state(false);
  let downloadsNavKey = $state(0); // incremented on re-navigate to Downloads to force Active tab

  // ── Command palette (Ctrl+P) ──
  let paletteOpen = $state(false);
  let paletteWatchlists = $state([]);

  // Reactive mirror of the language store. Reading this inside $derived makes
  // palette command labels recompute on language switch while the palette is
  // open (a bare get(t)(...) read would be one-shot and non-reactive).
  let currentLang = $state(get(lang));
  let unsubLang;

  const NAV_VIEWS = [
    { view: 'dashboard',  icon: '📊', labelKey: 'nav.dashboard' },
    { view: 'servers',    icon: '🖥️', labelKey: 'nav.servers' },
    { view: 'downloads',  icon: '⬇️', labelKey: 'nav.downloads' },
    { view: 'search',     icon: '🔍', labelKey: 'nav.searchPage' },
    { view: 'presets',    icon: '📋', labelKey: 'nav.presets' },
    { view: 'watchlists', icon: '👁️', labelKey: 'nav.watchlists' },
    { view: 'logs',       icon: '📜', labelKey: 'nav.logs' },
    { view: 'providers',  icon: '🌐', labelKey: 'nav.providers' },
    { view: 'settings',   icon: '⚙️', labelKey: 'nav.settings' },
  ];

  let paletteCommands = $derived([
    ...NAV_VIEWS.map(v => {
      const label = translate(currentLang, 'palette.goTo', { view: translate(currentLang, v.labelKey) });
      return { view: v.view, icon: v.icon, label, keywords: `${label} navigate ${v.view}` };
    }),
    { action: 'pauseAll',  icon: '⏸️', label: translate(currentLang, 'palette.pauseAll'), keywords: 'pause downloads queue' },
    { action: 'resumeAll', icon: '▶️', label: translate(currentLang, 'palette.resumeAll'), keywords: 'resume paused queue' },
    { action: 'stopAll',   icon: '🛑', label: translate(currentLang, 'palette.stopAll'), keywords: 'stop disconnect servers pause' },
    ...paletteWatchlists.map(w => ({
      action: 'runWatchlist',
      watchlistId: w.id,
      icon: '👁️',
      label: translate(currentLang, 'palette.runWatchlist', { name: w.name }),
      keywords: `watchlist ${w.name} run`,
    })),
  ]);

  // ── Admin token prompt state ──
  let showTokenModal = $state(false);
  let tokenInput = $state('');
  let tokenInputEl = $state(null); // ref for autofocus
  let tokenError = $state('');
  let pendingSystemView = $state('');
  let tokenTTLMinutes = $state(15);


  // Suppress auth modal during initial page mount (the initial data fetch
  // may return 401 — we don't want to interrupt the user before they even
  // try to access a protected view).
  let _authModalSuppressed = true;

  function toggleSidebar() { sidebarOpen = !sidebarOpen; }

  function navigateTo(view) {
    // If already on Downloads and clicking Downloads again, force remount
    // so the component switches back to the Active tab (from History).
    if (view === 'downloads' && $currentView === 'downloads') {
      downloadsNavKey++;
    }
    currentView.set(view);
    window.location.hash = view;
    sidebarOpen = false;
  }

  /** Handle requestToken event from sidebar — show token prompt modal */
  function onRequestToken(e) {
    sidebarOpen = false; // close mobile sidebar so modal is visible
    pendingSystemView = e.detail;
    tokenInput = '';
    tokenError = '';
    showTokenModal = true;
  }

  /** Submit the admin token — validate via a test call, store on success */
  async function submitToken() {
    const token = tokenInput.trim();
    if (!token) {
      tokenError = get(t)('auth.enterToken');
      return;
    }
    // Validate token by making a test call to a protected endpoint
    try {
      const res = await fetch('/api/logs?count=1', {
        headers: { 'X-Admin-Token': token }
      });
      if (res.status === 401) {
        tokenError = get(t)('auth.invalid');
        return;
      }
      if (!res.ok) {
        tokenError = get(t)('auth.serverError', { status: res.status });
        return;
      }
    } catch (e) {
      tokenError = get(t)('auth.connectionError', { msg: e.message });
      return;
    }
    // Token is valid — store
    setAdminToken(token, tokenTTLMinutes);
    hasAdminToken.set(true);
    showTokenModal = false;

    const targetView = pendingSystemView || $currentView;
    pendingSystemView = '';

    if (targetView && SYSTEM_VIEWS.has(targetView)) {
      // Force remount of the child component so it retries data loading
      // with the fresh token (Settings → SystemAPI.config(), Logs → SystemAPI.logs(), etc.).
      currentView.set('dashboard');
      await tick();
      navigateTo(targetView);
    } else if (targetView) {
      navigateTo(targetView);
    }
  }

  function cancelToken() {
    showTokenModal = false;
    tokenInput = '';
    tokenError = '';
    pendingSystemView = '';
  }

  // ── Command palette actions ──
  async function loadWatchlistCommands() {
    try {
      const list = await WatchlistsAPI.list();
      paletteWatchlists = (list || []).map(w => ({ id: w.id, name: w.name }));
    } catch {
      paletteWatchlists = [];
    }
  }

  async function refreshDownloadsStore() {
    try {
      const dls = await DownloadsAPI.list();
      downloads.set(dls?.downloads || dls || []);
    } catch {}
  }

  async function pauseAllDownloads() {
    const ids = $downloads.filter(d => d.status === 'downloading' || d.status === 'queued').map(d => d.id);
    if (!ids.length) return addToast(get(t)('dl.noDownloadsToPause'), 'warning');
    try {
      await DownloadsAPI.bulk(ids, 'pause');
      addToast(get(t)('dash.pausedN', { n: ids.length }), 'success');
      await refreshDownloadsStore();
    } catch (e) { addToast(e.message, 'error'); }
  }

  async function resumeAllDownloads() {
    const ids = $downloads.filter(d => d.status === 'paused').map(d => d.id);
    if (!ids.length) return addToast(get(t)('dl.noPausedToResume'), 'warning');
    try {
      await DownloadsAPI.bulk(ids, 'resume');
      addToast(get(t)('dl.resumedN', { n: ids.length }), 'success');
      await refreshDownloadsStore();
    } catch (e) { addToast(e.message, 'error'); }
  }

  async function stopAll() {
    const dlIds = $downloads.filter(d => d.status === 'downloading' || d.status === 'queued').map(d => d.id);
    const svIds = $servers.filter(s => s.status === 'connected').map(s => s.id);
    let messages = [];
    if (dlIds.length > 0) {
      try {
        await DownloadsAPI.bulk(dlIds, 'pause');
        messages.push(get(t)('dash.pausedN', { n: dlIds.length }));
      } catch (e) { messages.push(get(t)('dash.pauseFailed', { msg: e.message })); }
    }
    for (const id of svIds) {
      try { await ServersAPI.disconnect(id); } catch { /* best-effort */ }
    }
    if (svIds.length > 0) messages.push(get(t)('dash.disconnectedN', { n: svIds.length }));
    if (messages.length > 0) {
      addToast(messages.join(' — '), 'success');
    } else {
      addToast(get(t)('dash.nothingToStop'), 'info');
    }
    await refreshDownloadsStore();
  }

  async function runWatchlistById(id) {
    try {
      const result = await WatchlistsAPI.run(id);
      addToast(get(t)('wl.runComplete', { n: result?.new_packs?.length || 0 }), 'success');
    } catch (e) { addToast(e.message, 'error'); }
  }

  function handlePaletteSelect(cmd) {
    paletteOpen = false;
    if (cmd.action === 'close') return;
    if (cmd.view) {
      if (SYSTEM_VIEWS.has(cmd.view) && !$hasAdminToken) {
        pendingSystemView = cmd.view;
        tokenInput = '';
        tokenError = '';
        showTokenModal = true;
        return;
      }
      navigateTo(cmd.view);
      return;
    }
    if (cmd.action === 'pauseAll') { pauseAllDownloads(); return; }
    if (cmd.action === 'resumeAll') { resumeAllDownloads(); return; }
    if (cmd.action === 'stopAll') { stopAll(); return; }
    if (cmd.action === 'runWatchlist') { runWatchlistById(cmd.watchlistId); return; }
  }

  function getViewFromHash() {
    const hash = window.location.hash.replace('#', '') || 'dashboard';
    return hash.split('?')[0];
  }

  // ---- Browser Notifications (Fase 9.5) ----
  function showNotification(title, body, icon = '⚡') {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'granted') {
      new Notification(`${icon} ${title}`, { body, icon: '/favicon.ico' });
    }
  }

  // ---- SSE Event -> Notification mapping ----
  let notificationHandlers = [];
  let statsInterval; // periodic stats refresh timer
  let newDownloadTimer = null; // timer for batching download_queued fetches (cleared in onDestroy)

  // Autofocus the token input when the modal appears
  $effect(() => {
    if (showTokenModal && tokenInputEl) {
      // Delay to let the modal's slideUp animation (0.2s) finish and the
      // sidebar close animation complete, then focus and trigger the
      // virtual keyboard on mobile devices.
      const tid = setTimeout(() => {
        tokenInputEl.focus();
        // On mobile, programmatic focus alone may not open the keyboard;
        // dispatching a click on the input helps trigger it.
        tokenInputEl.click();
      }, 250);
      return () => clearTimeout(tid);
    }
  });

  // Global keyboard shortcuts — registered in onMount, removed in onDestroy.
  function handleGlobalKeydown(e) {
    if (e.key === 'Escape') { /* modals handle their own Escape */ }
    if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
      e.preventDefault();
      navigateTo('search');
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'l') {
      e.preventDefault();
      sidebarOpen = false; // close mobile sidebar so modal is visible
      tokenInput = '';
      tokenError = '';
      pendingSystemView = '';
      showTokenModal = true;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'p') {
      e.preventDefault();
      paletteOpen = !paletteOpen;
      if (paletteOpen) loadWatchlistCommands();
    }
  }

  function handleHashChange() {
    currentView.set(getViewFromHash());
  }

  onMount(async () => {
    // Show admin token modal whenever a protected API returns 401,
    // but NOT during the initial data fetch (avoid interrupting first paint).
    _authModalSuppressed = true;
    // Keep the language mirror in sync so palette labels stay reactive.
    unsubLang = lang.subscribe((v) => { currentLang = v; });
    onAuthFailure(() => {
      if (_authModalSuppressed) return;
      sidebarOpen = false; // close mobile sidebar so modal is visible
      showTokenModal = true;
      tokenError = get(t)('auth.sessionExpired');
    });

    // Periodically check if the cached token has expired
    startTokenExpiryCheck();

    // Register service worker for PWA
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js')
        .then(reg => console.log('[App] Service worker registered:', reg))
        .catch(err => console.warn('[App] SW registration failed:', err));
    }

    // Request notification permission on first visit
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }

    // Load initial data
    try {
      const [statsData, statusData, cfg, dls, srvs, ver] = await Promise.all([
        SystemAPI.stats().catch(() => null),
        SystemAPI.status().catch(() => null),
        SystemAPI.config().catch(() => null),
        DownloadsAPI.list().catch(() => []),
        ServersAPI.list().catch(() => []),
        SystemAPI.version().catch(() => null),
      ]);
      if (dls?.downloads || dls) downloads.set(dls?.downloads || dls);
      if (srvs) servers.set(srvs);
      if (statsData) stats.set(statsData);
      if (statusData) {
        status.set(statusData);
        // Extract token TTL from status response (public endpoint)
        if (statusData.token_ttl_minutes) tokenTTLMinutes = statusData.token_ttl_minutes;
        // Apply theme from /api/status (public endpoint — works without auth)
        if (statusData.ui_theme && (statusData.ui_theme === 'dark' || statusData.ui_theme === 'light')) {
          theme.set(statusData.ui_theme);
          localStorage.setItem('xdcc-theme', statusData.ui_theme);
          document.documentElement.setAttribute('data-theme', statusData.ui_theme);
        }
      }
      if (ver && ver.version) version.set(ver.version);
      if (cfg) {
        config.set(cfg);
      }
    } catch (e) { console.warn('Initial data load:', e); }

    // Initial data fetch done — allow the auth modal for subsequent 401s
    _authModalSuppressed = false;

    // Apply theme from localStorage as fallback (covers offline / no status response)
    const savedTheme = localStorage.getItem('xdcc-theme') || 'dark';
    theme.set(savedTheme);
    document.documentElement.setAttribute('data-theme', savedTheme);

    // Initialize SSE
    sseClient.onStatusChange = (s) => { sseStatus.set(s); };
    sseClient.connect();

    // Handle resync
    sseClient.on('resync_required', async () => {
      try {
        const [dls, s, st] = await Promise.all([
          DownloadsAPI.list(),
          SystemAPI.stats(),
          SystemAPI.status(),
        ]);
        downloads.set(dls?.downloads || dls || []);
        stats.set(s);
        status.set(st);
      } catch {}
    });

    // ---- Register SSE notification handlers (Fase 9.5) ----
    const notifyMap = {
      'download_completed': (d) => showNotification(get(t)('notif.downloadCompleteTitle'), get(t)('notif.downloadCompleteBody', { file: d.filename || get(t)('common.file') }), '✅'),
      'download_failed': (d) => showNotification(get(t)('notif.downloadFailedTitle'), get(t)('notif.downloadFailedBody', { file: escapeHtml(d.filename) || get(t)('common.file'), error: escapeHtml(d.error_message) || get(t)('notif.unknownError') }), '❌'),
      'disk_space_low': () => showNotification(get(t)('notif.lowDiskTitle'), get(t)('notif.lowDiskBody'), '⚠️'),
      'watchlist_new_results': (d) => showNotification(get(t)('notif.watchlistTitle'), get(t)('notif.watchlistBody', { name: d.watchlist_name || get(t)('notif.watchlistDefault') }), '🔔'),
    };

    for (const [eventType, handler] of Object.entries(notifyMap)) {
      const unsub = sseClient.on(eventType, handler);
      notificationHandlers.push(unsub);
    }

    // ---- SSE event -> downloads store updates ----
    // Most events carry full data in the SSE payload — we update the store
    // directly without REST calls, eliminating redundant API traffic.
    // Only complex multi-change events (bulk_action_result, alternative_found)
    // trigger a full list refresh.

    // Helper: update a single download in the store by ID (no REST call)
    function updateDownload(id, updates) {
      downloads.update($dls => $dls.map(d => d.id === id ? { ...d, ...updates } : d));
    }

    // Helper: remove a download from the store by ID (no REST call)
    function removeDownload(id) {
      downloads.update($dls => $dls.filter(d => d.id !== id));
    }

    // Helper: insert or merge a fetched download record, keyed by id.
    // A fetched record can be stale (the request may run while the download is
    // moving queue → downloading): never move an existing entry back to
    // "queued", and never re-add a download that already finished.
    const FINISHED_STATUSES = ['completed', 'failed', 'skipped_existing'];
    function upsertDownload(dl, statusOverride) {
      if (!dl || dl.id == null || FINISHED_STATUSES.includes(dl.status)) return;
      downloads.update($dls => {
        const idx = $dls.findIndex(d => d.id === dl.id);
        if (idx < 0) {
          return [...$dls, { ...dl, ...(statusOverride ? { status: statusOverride } : {}) }];
        }
        const existing = $dls[idx];
        let status = existing.status === 'queued' ? dl.status : existing.status;
        if (statusOverride) status = statusOverride;
        const next = [...$dls];
        next[idx] = { ...dl, ...existing, status };
        return next;
      });
    }

    // ── Direct store updates (SSE payload has all needed data) ──

    sseClient.on('download_progress', (d) => {
      updateDownload(d.download_id, {
        progress_bytes: d.progress_bytes,
        speed_bps: d.speed_bps,
        file_size: d.file_size || undefined  // DCC total bytes (may be more accurate)
      });
    });

    sseClient.on('download_started', (d) => {
      // If the download isn't in the store yet (e.g., download_queued's
      // targeted fetch failed), fall back to a single-download REST fetch.
      let downloadFound = false;
      downloads.update($dls => {
        const exists = $dls.some(dl => dl.id === d.download_id);
        if (exists) {
          downloadFound = true;
          return $dls.map(dl => dl.id === d.download_id ? { ...dl, status: 'downloading' } : dl);
        }
        return $dls; // not in store — fallback: fetch it
      });
      if (!downloadFound) {
        DownloadsAPI.get(d.download_id).then(dl => {
          upsertDownload(dl, 'downloading');
        }).catch(() => {});
      }
    });

    sseClient.on('download_completed', (d) => {
      removeDownload(d.download_id); // completed → gone from active list
    });

    sseClient.on('download_failed', (d) => {
      removeDownload(d.download_id); // failed → gone from active list
    });

    sseClient.on('download_skipped', (d) => {
      removeDownload(d.download_id); // skipped → gone from active list
    });

    sseClient.on('download_paused', (d) => {
      updateDownload(d.download_id, { status: 'paused' });
    });

    sseClient.on('download_removed', (d) => {
      removeDownload(d.download_id);
    });

    sseClient.on('download_metadata_update', (d) => {
      updateDownload(d.download_id, {
        filename: d.filename,
        file_size: d.file_size
      });
    });

    // ── Targeted single-download fetch (download_queued needs full record) ──
    // Debounced to batch rapid successive enqueues into a single fetch per ID.
    const pendingNewIds = new Set();
    newDownloadTimer = null;
    sseClient.on('download_queued', (d) => {
      pendingNewIds.add(d.download_id);
      if (newDownloadTimer) clearTimeout(newDownloadTimer);
      newDownloadTimer = setTimeout(async () => {
        const ids = [...pendingNewIds];
        pendingNewIds.clear();
        for (const id of ids) {
          try {
            const dl = await DownloadsAPI.get(id);
            upsertDownload(dl);
          } catch { /* transient — download will appear on next full refresh */ }
        }
      }, 300);
    });

    // ── Full REST refresh (complex multi-change events only) ──
    const refreshDownloads = debounce(async () => {
      try {
        const dls = await DownloadsAPI.list();
        downloads.set(dls?.downloads || dls || []);
      } catch {}
    }, 500);

    sseClient.on('download_bulk_action_result', refreshDownloads);
    sseClient.on('download_alternative_found', refreshDownloads);

    // ---- SSE event -> servers store: direct, immediate updates ----
    // These run in App.svelte (always mounted) so the store is updated
    // regardless of which view is active. Child components (Dashboard,
    // Servers) also listen for toast/connecting-state management.
    // Updates are done via servers.update() to avoid replacing the entire
    // array, which would race with child-component state.
    sseClient.on('server_connected', (data) => {
      const serverId = data.server_id;
      if (serverId) {
        servers.update(list => list.map(s =>
          s.id === serverId ? { ...s, status: 'connected' } : s
        ));
      }
    });

    sseClient.on('server_disconnected', (data) => {
      const serverId = data.server_id;
      if (serverId) {
        servers.update(list => list.map(s =>
          s.id === serverId ? { ...s, status: 'disconnected' } : s
        ));
      }
    });

    sseClient.on('server_reconnecting', (data) => {
      const serverId = data.server_id;
      if (serverId) {
        servers.update(list => list.map(s =>
          s.id === serverId ? { ...s, status: 'reconnecting' } : s
        ));
      }
    });

    // ---- SSE event -> watchlists store refresh ----
    // watchlist_new_results carries minimal data (name, pack count);
    // full refresh keeps the store consistent with the server.
    const refreshWatchlists = debounce(async () => {
      try {
        const wl = await WatchlistsAPI.list();
        watchlists.set(wl || []);
      } catch {}
    }, 500);
    sseClient.on('watchlist_new_results', refreshWatchlists);

    // ---- SSE event -> servers/status debounced refresh (channels only) ----
    // Channel events (join/leave/topic) affect channel_count and channel
    // lists, so they need a REST fetch for consistency.  We merge instead
    // of replacing so that direct store updates (server status) applied by
    // the handlers above are never overwritten.
    // Debounce to prevent connection pool saturation.
    const refreshServers = debounce(async () => {
      try {
        const [serversData, statsData, statusData] = await Promise.all([
          ServersAPI.list().catch(() => null),
          SystemAPI.stats().catch(() => null),
          SystemAPI.status().catch(() => null),
        ]);
        if (serversData) {
          servers.update(current => {
            const restMap = new Map(serversData.map(s => [s.id, s]));
            // Preserve existing servers, overlay REST fields (channel_count etc.)
            const merged = current.map(s => {
              const rest = restMap.get(s.id);
              return rest ? { ...rest, status: s.status } : s;
            });
            // Add servers from REST not yet in the store (e.g. added by another client)
            const currentIds = new Set(current.map(cs => cs.id));
            for (const s of serversData) {
              if (!currentIds.has(s.id)) merged.push(s);
            }
            return merged;
          });
        }
        if (statsData) stats.set(statsData);
        if (statusData) status.set(statusData);
      } catch {}
    }, 1000); // 1s debounce

    const channelEvents = ['channel_joined', 'channel_left', 'channel_topic_updated'];
    for (const evt of channelEvents) {
      sseClient.on(evt, refreshServers);
    }

    // ---- Periodic stats refresh (uptime, disk, speed counters) ----
    // Stats are computed server-side and need periodic polling to stay fresh.
    const refreshStatsOnly = async () => {
      try {
        const [statsData, statusData] = await Promise.all([
          SystemAPI.stats().catch(() => null),
          SystemAPI.status().catch(() => null),
        ]);
        if (statsData) stats.set(statsData);
        if (statusData) status.set(statusData);
      } catch {}
    };
    statsInterval = setInterval(refreshStatsOnly, 30000); // every 30s

    // Setup hash routing
    const view = getViewFromHash();
    currentView.set(view);

    window.addEventListener('hashchange', handleHashChange);

    // Keyboard shortcuts
    window.addEventListener('keydown', handleGlobalKeydown);
  });

  onDestroy(() => {
    if (newDownloadTimer) clearTimeout(newDownloadTimer);
    sseClient.disconnect();
    notificationHandlers.forEach(fn => fn());
    clearInterval(statsInterval);
    stopTokenExpiryCheck();
    if (unsubLang) unsubLang();
    window.removeEventListener('keydown', handleGlobalKeydown);
    window.removeEventListener('hashchange', handleHashChange);
  });
</script>

<div class="app-layout">
  <Sidebar {sidebarOpen} {toggleSidebar}
    on:navigate={(e) => navigateTo(e.detail)}
    on:requestToken={onRequestToken} />

  <div class="mobile-header">
    <button class="hamburger" onclick={toggleSidebar} aria-label={$t('app.openMenu')}>
      ☰
      {#if $downloadsBadge > 0}
        <span class="hamburger-badge">{$downloadsBadge}</span>
      {/if}
      {#if $watchlistsBadge > 0}
        <span class="hamburger-badge hamburger-badge-watchlist">{$watchlistsBadge}</span>
      {/if}
    </button>
    <div class="header-title">XDCC Manager</div>
    {#if $version}
      <div class="header-version" title={$t('sidebar.serverVersion')}>v{$version}</div>
    {/if}
  </div>

  <main class="main-content">
    <div class="page-header">
      {#if $currentView === 'dashboard'}
        <h1 class="page-title">{$t('page.dashboard')}</h1>
        <p class="page-subtitle">{$t('page.dashboardSub')}</p>
      {:else if $currentView === 'servers'}
        <h1 class="page-title">{$t('page.servers')}</h1>
        <p class="page-subtitle">{$t('page.serversSub')}</p>
      {:else if $currentView === 'downloads'}
        <h1 class="page-title">{$t('page.downloads')}</h1>
        <p class="page-subtitle">{$t('page.downloadsSub')}</p>
      {:else if $currentView === 'search'}
        <h1 class="page-title">{$t('page.search')}</h1>
        <p class="page-subtitle">{$t('page.searchSub')}</p>
      {:else if $currentView === 'presets'}
        <h1 class="page-title">{$t('page.presets')}</h1>
        <p class="page-subtitle">{$t('page.presetsSub')}</p>
      {:else if $currentView === 'watchlists'}
        <h1 class="page-title">{$t('page.watchlists')}</h1>
        <p class="page-subtitle">{$t('page.watchlistsSub')}</p>
      {:else if $currentView === 'providers'}
        <h1 class="page-title">{$t('page.providers')}</h1>
        <p class="page-subtitle">{$t('page.providersSub')}</p>
      {:else if $currentView === 'settings'}
        <h1 class="page-title">{$t('page.settings')}</h1>
        <p class="page-subtitle">{$t('page.settingsSub')}</p>
      {:else if $currentView === 'logs'}
        <h1 class="page-title">{$t('page.logs')}</h1>
        <p class="page-subtitle">{$t('page.logsSub')}</p>
      {/if}
    </div>

    {#if $currentView === 'dashboard'}
      <Dashboard />
    {:else if $currentView === 'servers'}
      <Servers on:navigate />
    {:else if $currentView === 'downloads'}
      {#key downloadsNavKey}
        <Downloads />
      {/key}
    {:else if $currentView === 'search'}
      <Search />
    {:else if $currentView === 'presets'}
      <Presets />
    {:else if $currentView === 'watchlists'}
      <Watchlists />
    {:else if $currentView === 'providers'}
      <Providers />
    {:else if $currentView === 'settings'}
      <Settings />
    {:else if $currentView === 'logs'}
      <Logs />
    {/if}
  </main>
</div>

<!-- Admin token prompt modal (shown when accessing SYSTEM section without token) -->
<Modal title={$t('auth.title')} visible={showTokenModal} on:close={cancelToken}>
  <div class="token-prompt">
    <p class="text-sm text-muted mb-1">
      {$t('auth.requiredText')} <code>XDCC_SECURITY_ADMIN_TOKEN</code> {$t('auth.envVar')}
    </p>
    <input
      type="password"
      class="form-input"
      placeholder={$t('auth.placeholder')}
      bind:value={tokenInput}
      bind:this={tokenInputEl}
      inputmode="text"
      autocomplete="off"
      onkeydown={(e) => e.key === 'Enter' && submitToken()}
    />
    {#if tokenError}
      <p class="text-sm text-danger mt-1">{tokenError}</p>
    {/if}
    <p class="text-xs text-muted mt-1">
      {$t('auth.stored', { n: tokenTTLMinutes })}
    </p>
    <div class="modal-actions">
      <button class="btn btn-sm btn-ghost" onclick={cancelToken}>{$t('auth.cancel')}</button>
      <button class="btn btn-sm btn-primary" onclick={submitToken}>{$t('auth.submit')}</button>
    </div>
  </div>
</Modal>

<ConnectionStatus />
<Toast />
<CommandPalette visible={paletteOpen} commands={paletteCommands} onSelect={handlePaletteSelect} />

<style>
  .app-layout { display: flex; width: 100%; min-height: 100vh; }
  .main-content {
    margin-left: var(--sidebar-width);
    flex: 1;
    padding: 1.5rem 2rem;
    max-width: calc(100vw - var(--sidebar-width));
  }
  .page-header { margin-bottom: 1.5rem; }
  .page-title { font-size: 1.5rem; font-weight: 700; margin-bottom: 0.25rem; }
  .page-subtitle { color: var(--text-secondary); font-size: 0.9rem; }
  
  /* Mobile adjustments */
  .mobile-header {
    display: none;
    align-items: center;
    padding: 0 1rem;
    background: var(--bg-secondary);
    border-bottom: 1px solid var(--border-color);
    position: sticky;
    top: 0;
    z-index: 99;
    height: 56px;
    box-shadow: 0 1px 3px rgba(0,0,0,0.1);
    width: 100%;
  }

  .header-title {
    font-size: 1.25rem;
    font-weight: 700;
    margin-left: 1rem;
    color: var(--text-primary);
  }
  .header-version {
    margin-left: auto;
    padding-right: 0.5rem;
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }
  .hamburger { 
    display: none; 
    background: none; 
    border: none; 
    color: var(--text-primary); 
    font-size: 1.5rem; 
    cursor: pointer; 
    padding: 0.5rem;
    border-radius: 8px;
    position: relative;
  }
  .hamburger:hover { background: var(--bg-hover); }
  .hamburger-badge {
    position: absolute;
    top: 0;
    right: -2px;
    background: var(--danger);
    color: #fff;
    font-size: 0.65rem;
    font-weight: 700;
    min-width: 18px;
    height: 18px;
    line-height: 18px;
    text-align: center;
    border-radius: 999px;
    padding: 0 4px;
    box-shadow: 0 1px 3px rgba(0,0,0,0.4);
    animation: badgePop 0.3s ease;
  }
  .hamburger-badge-watchlist {
    top: auto;
    bottom: 0;
    right: -2px;
    background: var(--accent);
  }
  @keyframes badgePop {
    from { transform: scale(0); }
    60%  { transform: scale(1.3); }
    to   { transform: scale(1); }
  }

  @media (max-width: 768px) {
    .app-layout { flex-direction: column; }
    .main-content { margin-left: 0; padding: 1rem; max-width: 100vw; }
    .mobile-header { display: flex; }
    .hamburger { display: block; }
  }
</style>
