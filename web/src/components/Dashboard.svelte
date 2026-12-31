<script>
  import { onMount, onDestroy } from 'svelte';
  import { stats, status, downloads, activeDownloads, servers, navigateTo } from '../lib/stores.js';
  import { ServersAPI, DownloadsAPI, sseClient } from '../lib/api.js';
  import { formatBytes, formatSpeed, formatUptime, formatETA, statusBadge } from '../lib/utils.js';
  import { addToast } from '../lib/stores.js';
  import { t } from '../lib/i18n.js';
  import { get } from 'svelte/store';

  let connectingServers = $state(new Set());
  // Timeout IDs for connect fallback (if SSE doesn't respond within 15s)
  let connectTimeouts = new Map();
  let unsubServerConnected, unsubServerDisconnected;

  onMount(() => {
    // Helper: clear a connect timeout and remove from connecting set
    function onConnectResolved(serverId) {
      if (connectTimeouts.has(serverId)) {
        clearTimeout(connectTimeouts.get(serverId));
        connectTimeouts.delete(serverId);
      }
      if (connectingServers.has(serverId)) {
        connectingServers = new Set([...connectingServers].filter(x => x !== serverId));
      }
    }

    // Server status store updates are handled in App.svelte (always mounted).
    // We only manage toast notifications and connecting state here.
    unsubServerConnected = sseClient.on('server_connected', (data) => {
      const serverId = data.server_id;
      if (serverId && connectingServers.has(serverId)) {
        onConnectResolved(serverId);
        const addr = data.server_addr || '';
        addToast(addr ? get(t)('dash.connectedTo', { addr }) : get(t)('dash.serverConnected'), 'success');
      }
    });

    unsubServerDisconnected = sseClient.on('server_disconnected', (data) => {
      const serverId = data.server_id;
      if (serverId && connectingServers.has(serverId)) {
        onConnectResolved(serverId);
        const addr = data.server_addr || '';
        addToast(addr ? get(t)('dash.connectionFailedTo', { addr }) : get(t)('dash.connectionFailed'), 'error');
      }
    });
  });

  onDestroy(() => {
    // Clear all pending connect timeouts to prevent memory leaks
    for (const tid of connectTimeouts.values()) clearTimeout(tid);
    connectTimeouts.clear();
    if (unsubServerConnected) unsubServerConnected();
    if (unsubServerDisconnected) unsubServerDisconnected();
  });

  async function loadServers() {
    try {
      servers.set(await ServersAPI.list());
    } catch (e) {
      // Silently ignore; servers may not be loaded yet
    }
  }

  function scheduleConnectTimeout(serverId) {
    if (connectTimeouts.has(serverId)) {
      clearTimeout(connectTimeouts.get(serverId));
    }
    const tid = setTimeout(async () => {
      connectTimeouts.delete(serverId);
      if (connectingServers.has(serverId)) {
        connectingServers = new Set([...connectingServers].filter(x => x !== serverId));
        await loadServers();
      }
    }, 15000);
    connectTimeouts.set(serverId, tid);
  }

  async function connectServer(id) {
    connectingServers = new Set([...connectingServers, id]);
    scheduleConnectTimeout(id);
    try {
      await ServersAPI.connect(id);
      // Wait for SSE server_connected (success) or server_disconnected (failure)
      // before showing any toast or removing from the connecting set.
      // The scheduleConnectTimeout provides a 15s fallback if SSE doesn't respond.
    } catch (e) {
      if (connectTimeouts.has(id)) {
        clearTimeout(connectTimeouts.get(id));
        connectTimeouts.delete(id);
      }
      connectingServers = new Set([...connectingServers].filter(x => x !== id));
      addToast(e.message, 'error');
    }
  }

  async function disconnectServer(id) {
    // Clean up any pending connect timeout and remove from connecting set
    if (connectTimeouts.has(id)) {
      clearTimeout(connectTimeouts.get(id));
      connectTimeouts.delete(id);
    }
    connectingServers = new Set([...connectingServers].filter(x => x !== id));
    try {
      await ServersAPI.disconnect(id);
      addToast(get(t)('dash.serverDisconnected'), 'info');
      await loadServers();
    } catch (e) { addToast(e.message, 'error'); }
  }

  async function stopAll() {
    if (!window.confirm(get(t)('dash.stopAllConfirm'))) return;
    const dlIds = $downloads.filter(d => d.status === 'downloading' || d.status === 'queued').map(d => d.id);
    const svIds = $servers.filter(s => s.status === 'connected').map(s => s.id);

    // Clean up all pending connect timeouts and connecting state
    for (const tid of connectTimeouts.values()) clearTimeout(tid);
    connectTimeouts.clear();
    connectingServers = new Set();

    let messages = [];

    // Pause all downloads
    if (dlIds.length > 0) {
      try {
        await DownloadsAPI.bulk(dlIds, 'pause');
        messages.push(get(t)('dash.pausedN', { n: dlIds.length }));
      } catch (e) { messages.push(get(t)('dash.pauseFailed', { msg: e.message })); }
    }

    // Disconnect all servers
    for (const id of svIds) {
      try {
        await ServersAPI.disconnect(id);
      } catch (e) { /* best-effort */ }
    }
    if (svIds.length > 0) messages.push(get(t)('dash.disconnectedN', { n: svIds.length }));

    if (messages.length > 0) {
      addToast(messages.join(' — '), 'success');
    } else {
      addToast(get(t)('dash.nothingToStop'), 'info');
    }

    await loadServers();
  }

  let s = $derived($stats || {});
  let st = $derived($status || {});
  let connectedCount = $derived($servers.filter(s => s.status === 'connected').length);
  let serverTotal = $derived($servers.length);

  // Completed card: rotates through day / week / month / year on click
  const PERIODS = [
    { key: 'day',   labelKey: 'dash.completedToday',   ms: 86400000 },
    { key: 'week',  labelKey: 'dash.completedWeek',  ms: 7 * 86400000 },
    { key: 'month', labelKey: 'dash.completedMonth', ms: 30 * 86400000 },
    { key: 'year',  labelKey: 'dash.completedYear',  ms: 365 * 86400000 },
  ];
  let completedPeriodIdx = $state(0);

  function toggleCompletedPeriod() {
    completedPeriodIdx = (completedPeriodIdx + 1) % PERIODS.length;
  }

  let completedCount = $derived.by(() => {
    const cutoff = Date.now() - PERIODS[completedPeriodIdx].ms;
    return $downloads.filter(d =>
      d.status === 'completed' && d.completed_at &&
      new Date(d.completed_at).getTime() > cutoff
    ).length;
  });

  // -----------------------------------------------------------------------
  // Pulse animation helpers: trigger a brief scale pulse when values change
  // -----------------------------------------------------------------------

  // Refs for each stat-value element
  let pulseRefServers = $state(null);
  let pulseRefActive = $state(null);
  let pulseRefQueued = $state(null);
  let pulseRefCompleted = $state(null);
  let pulseRefBytes = $state(null);
  let pulseRefSpeed = $state(null);
  let pulseRefUptime = $state(null);
  let pulseRefDisk = $state(null);

  function triggerPulse(el) {
    if (!el) return;
    el.classList.remove('stat-value-pulse');
    // Force reflow to restart the animation
    void el.offsetWidth;
    el.classList.add('stat-value-pulse');
  }

  $effect(() => { triggerPulse(pulseRefServers); connectedCount; serverTotal; });
  $effect(() => { triggerPulse(pulseRefActive); $activeDownloads.length; });
  $effect(() => { triggerPulse(pulseRefQueued); $downloads.filter(d => d.status === 'queued').length; });
  $effect(() => { triggerPulse(pulseRefCompleted); completedCount; });
  $effect(() => { triggerPulse(pulseRefBytes); s.total_downloaded_bytes; });
  $effect(() => { triggerPulse(pulseRefSpeed); s.average_speed_bps; });
  $effect(() => { triggerPulse(pulseRefUptime); s.uptime_seconds; st.uptime_seconds; });
  $effect(() => { triggerPulse(pulseRefDisk); s.disk_free_bytes; st.disk_free_bytes; });
</script>

<div style="display:flex; align-items:center; justify-content:flex-end; margin-bottom:1rem">
    {#if $downloads.filter(d => d.status === 'downloading' || d.status === 'queued').length > 0 || $servers.filter(s => s.status === 'connected').length > 0}
      <button class="btn btn-danger" onclick={stopAll}>{$t('dash.stopAll')}</button>
    {/if}
  </div>

<div class="stats-grid">
  <div class="stat-card">
    <div class="stat-label">{$t('dash.serversOnline')}</div>
    <div class="stat-value" class:success={connectedCount > 0} class:warning={connectedCount === 0} bind:this={pulseRefServers}>
      {connectedCount}/{serverTotal}
    </div>
  </div>
  <div class="stat-card">
    <div class="stat-label">{$t('dash.activeDownloads')}</div>
    <div class="stat-value info" bind:this={pulseRefActive}>{$activeDownloads.length}</div>
  </div>
  <div class="stat-card">
    <div class="stat-label">{$t('dash.queued')}</div>
    <div class="stat-value warning" bind:this={pulseRefQueued}>{Math.max(0, $downloads.filter(d => d.status === 'queued').length)}</div>
  </div>
  <div class="stat-card stat-card-clickable" role="button" tabindex="0"
       onclick={toggleCompletedPeriod}
       onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleCompletedPeriod(); } }}
       title={$t('dash.completedPeriodTitle')}>
    <div class="stat-label">
      {$t(PERIODS[completedPeriodIdx].labelKey)}
      <span class="stat-label-hint">↻</span>
    </div>
    <div class="stat-value success" bind:this={pulseRefCompleted}>{completedCount}</div>
  </div>
</div>

<div class="stats-grid">
  <div class="stat-card">
    <div class="stat-label">{$t('dash.totalDownloaded')}</div>
    <div class="stat-value" bind:this={pulseRefBytes}>{formatBytes(s.total_downloaded_bytes || 0)}</div>
  </div>
  <div class="stat-card">
    <div class="stat-label">{$t('dash.downloadSpeed')}</div>
    <div class="stat-value" bind:this={pulseRefSpeed}>{formatSpeed(s.average_speed_bps || 0)}</div>
    <div class="stat-sub" class:stat-sub-live={$activeDownloads.length > 0}>
      {$activeDownloads.length > 0 ? $t('dash.live') : $t('dash.historicalAvg')}
    </div>
  </div>
  <div class="stat-card">
    <div class="stat-label">{$t('dash.serverUptime')}</div>
    <div class="stat-value" bind:this={pulseRefUptime}>{formatUptime(s.uptime_seconds || st.uptime_seconds || 0)}</div>
  </div>
  <div class="stat-card">
    <div class="stat-label">{$t('dash.diskFree')}</div>
    <div class="stat-value" bind:this={pulseRefDisk}>{formatBytes(s.disk_free_bytes || st.disk_free_bytes || 0)}</div>
  </div>
</div>

{#if $activeDownloads.length > 0}
  <div class="card mt-2">
    <div class="card-header">
      <span class="card-title">{$t('dash.currentlyDownloading')}</span>
    </div>
    <div class="table-container">
      <table>
        <thead><tr><th>{$t('common.file')}</th><th class="hide-mobile">{$t('common.bot')}</th><th class="hide-mobile">{$t('common.progress')}</th><th class="hide-mobile">{$t('common.speed')}</th><th>{$t('common.eta')}</th></tr></thead>
        <tbody>
          {#each $activeDownloads as d (d.id)}
            <tr>
              <td class="truncate" style="max-width:250px">{d.filename || $t('common.unknown')}</td>
              <td class="hide-mobile">{d.bot || '—'}</td>
              <td class="hide-mobile" style="min-width:140px">
                <div class="text-sm" style="display:flex;justify-content:space-between">
                  <span>{formatBytes(d.progress_bytes)} / {formatBytes(d.file_size)}</span>
                  <span>{d.file_size > 0 ? Math.round((d.progress_bytes / d.file_size) * 100) : 0}%</span>
                </div>
                <div class="progress-bar">
                  <div class="progress-fill" style="width:{d.file_size > 0 ? Math.min(100, (d.progress_bytes / d.file_size) * 100) : 0}%"></div>
                </div>
              </td>
              <td class="text-sm hide-mobile">{formatSpeed(d.speed_bps)}</td>
              <td class="text-sm">{formatETA(d.file_size - d.progress_bytes, d.speed_bps)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </div>
{/if}

<div class="card mt-2">
  <div class="card-header">
    <span class="card-title">{$t('dash.servers')}</span>
    <button class="btn btn-sm btn-primary" onclick={() => navigateTo('servers')}>{$t('dash.manage')}</button>
  </div>
  {#if $servers.length > 0}
    <div class="table-container">
      <table>
        <thead><tr><th>{$t('common.server')}</th><th class="hide-mobile">{$t('common.status')}</th><th class="hide-mobile">{$t('dash.channels')}</th><th class="hide-mobile">{$t('dash.uptime')}</th><th>{$t('common.actions')}</th></tr></thead>
        <tbody>
          {#each $servers as srv}
            <tr>
              <td>{srv.address || srv.server_address}:{srv.port || 6667}</td>
              <td class="hide-mobile"><span class="badge badge-{statusBadge(srv.status).cls}"><span class="badge-dot"></span>{srv.status}</span></td>
              <td class="hide-mobile">{srv.channel_count || 0}</td>
              <td class="hide-mobile">{formatUptime(srv.uptime_seconds || 0)}</td>
              <td>
                {#if connectingServers.has(srv.id)}
                  <button class="btn btn-sm btn-success" disabled>{$t('dash.connecting')}</button>
                {:else if srv.status !== 'connected'}
                  <button class="btn btn-sm btn-success" onclick={() => connectServer(srv.id)}>{$t('dash.connect')}</button>
                {:else}
                  <button class="btn btn-sm btn-danger" onclick={() => disconnectServer(srv.id)}>{$t('dash.disconnect')}</button>
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}
    <div class="empty-state"><div class="empty-state-text">{$t('dash.noServers')}</div></div>
  {/if}
</div>

<style>
  @media (max-width: 768px) {
    .hide-mobile {
      display: none;
    }
  }
</style>
