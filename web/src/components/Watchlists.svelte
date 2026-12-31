<script>
  import { onMount, onDestroy } from 'svelte';
  import { watchlists, addToast, navigateToSearch } from '../lib/stores.js';
  import { WatchlistsAPI, DownloadsAPI } from '../lib/api.js';
  import { escapeHtml, createEditFormFocuser } from '../lib/utils.js';
  import { MAIN_WATCHLIST_COL_WIDTHS } from '../lib/columnDefaults.js';
  import { t } from '../lib/i18n.js';
  import { get } from 'svelte/store';
  import Modal from './Modal.svelte';

  let loading = $state(true);
  let editingId = $state(null);
  let form = $state({ name: '', query: '', interval_minutes: 600, providers: [], min_size: '', max_size: '', notify_enabled: true, auto_enqueue: false, enabled: true });
  let formCard = $state(null);
  let queryInput = $state(null);
  let formHighlight = $state(false);

  // ---- Sort state ----
  let sortKey = $state('new');
  let sortAsc = $state(false);

  let sortedWatchlists = $derived.by(() => {
    const list = [...$watchlists];
    const dir = sortAsc ? 1 : -1;
    list.sort((a, b) => {
      let va, vb;
      switch (sortKey) {
        case 'name':
          va = (a.name || '').toLowerCase();
          vb = (b.name || '').toLowerCase();
          break;
        case 'query':
          va = (a.query || '').toLowerCase();
          vb = (b.query || '').toLowerCase();
          break;
        case 'interval':
          va = a.interval_minutes ?? 60;
          vb = b.interval_minutes ?? 60;
          break;
        case 'last_run':
          va = a.last_checked_at ? new Date(a.last_checked_at).getTime() : 0;
          vb = b.last_checked_at ? new Date(b.last_checked_at).getTime() : 0;
          break;
        case 'new':
          va = (a.last_results?.length || 0);
          vb = (b.last_results?.length || 0);
          break;
        default:
          return 0;
      }
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return 0;
    });
    return list;
  });

  function toggleSort(key) {
    if (sortKey === key) {
      sortAsc = !sortAsc;
    } else {
      sortKey = key;
      sortAsc = true;
    }
  }

  function sortArrow(key) {
    if (sortKey !== key) return '';
    return sortAsc ? ' ▲' : ' ▼';
  }

  const focusEditForm = createEditFormFocuser();

  // --- Results modal state ---
  let showResultsModal = $state(false);
  let resultsWatchlist = $state(null);
  let resultsItems = $state([]);
  let resultsFilterFilename = $state('');
  let resultsFilterBot = $state('');

  let filteredResults = $derived.by(() => {
    const ff = resultsFilterFilename.trim().toLowerCase();
    const bf = resultsFilterBot.trim().toLowerCase();
    if (!ff && !bf) return resultsItems;
    return resultsItems.filter(item => {
      const fn = (item.filename || '').toLowerCase();
      const bn = (item.bot || '').toLowerCase();
      return fn.includes(ff) && bn.includes(bf);
    });
  });

  // --- Column visibility for main watchlist table (persisted to localStorage) ---
  const MAIN_COL_VIS_KEY = 'xdcc-watchlist-main-columns';
  let mainColumnVis = $state({ name: true, query: true, interval: true, last_run: true, new: true, actions: true });
  let mainShowColumnPicker = $state(false);

  // --- Resizable column widths for main table (persisted to localStorage) ---
  const MAIN_COL_WIDTHS_KEY = 'xdcc-watchlist-main-column-widths';
  const MAIN_MIN_COL_WIDTH = 50;
  const MAIN_COL_LABELS = { name: 'common.name', query: 'common.query', interval: 'wl.interval', last_run: 'wl.lastRun', new: 'wl.new', actions: 'common.actions' };
  const MAIN_COL_ORDER = ['name', 'query', 'interval', 'last_run', 'new', 'actions'];
  let mainColumnWidths = $state({ name: 180, query: 200, interval: 80, last_run: 150, new: 60, actions: 140 });
  let mainResizing = $state(null);
  let mainDragIndicator = $state(null);
  let mainTable = $state();

  function loadMainColumnVis() {
    try {
      const saved = JSON.parse(localStorage.getItem(MAIN_COL_VIS_KEY));
      if (saved && typeof saved === 'object') { mainColumnVis = { ...mainColumnVis, ...saved }; }
    } catch {}
  }

  function toggleMainColumn(col) {
    mainColumnVis = { ...mainColumnVis, [col]: !mainColumnVis[col] };
  }

  function loadMainColumnWidths() {
    try {
      const saved = JSON.parse(localStorage.getItem(MAIN_COL_WIDTHS_KEY));
      if (saved && typeof saved === 'object') { mainColumnWidths = { ...mainColumnWidths, ...saved }; }
    } catch {}
  }

  function mainGetVisibleColIndex(col) {
    let idx = 0;
    for (const c of MAIN_COL_ORDER) {
      if (c === col) return idx;
      if (mainColumnVis[c]) idx++;
    }
    return -1;
  }

  function endMainResize() {
    if (mainResizing) {
      mainResizing = null;
      mainDragIndicator = null;
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    }
  }

  function mainStartResize(e, col) {
    e.preventDefault();
    e.stopPropagation();
    mainResizing = { col, startX: e.clientX, startWidth: mainColumnWidths[col] };
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    const container = e.target.closest('.table-container');
    if (container) {
      const r = container.getBoundingClientRect();
      mainDragIndicator = { x: e.clientX, top: r.top, height: r.height };
    }
  }

  function mainAutoFitColumn(e, col) {
    const colIdx = mainGetVisibleColIndex(col);
    if (colIdx < 0) return;
    const table = e?.target?.closest?.('table') || mainTable;
    if (!table) return;
    const m = document.createElement('span');
    m.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;font-family:Inter,-apple-system,BlinkMacSystemFont,sans-serif;';
    document.body.appendChild(m);
    let maxW = MAIN_MIN_COL_WIDTH;
    m.style.fontWeight = '600';
    m.style.fontSize = '0.8rem';
    m.textContent = get(t)(MAIN_COL_LABELS[col]) || col;
    maxW = Math.max(maxW, m.offsetWidth + 30);
    m.style.fontWeight = 'normal';
    m.style.fontSize = '0.88rem';
    for (const row of table.querySelectorAll('tbody tr')) {
      const cell = /** @type {HTMLTableRowElement} */ (row).cells[colIdx];
      if (!cell) continue;
      m.textContent = cell.textContent.trim();
      const w = m.offsetWidth + 30;
      if (w > maxW) maxW = w;
    }
    document.body.removeChild(m);
    mainColumnWidths[col] = Math.max(MAIN_MIN_COL_WIDTH, Math.ceil(maxW));
  }

  function mainAutoFitAllColumns(e) {
    for (const col of Object.keys(mainColumnVis)) {
      if (mainColumnVis[col]) {
        mainAutoFitColumn(e, col);
      }
    }
  }

  function mainResetColumnWidths() {
    mainColumnWidths = { ...MAIN_WATCHLIST_COL_WIDTHS };
  }

  // Persist main column visibility to localStorage
  $effect(() => {
    const vis = mainColumnVis;
    try { localStorage.setItem(MAIN_COL_VIS_KEY, JSON.stringify(vis)); } catch {}
  });

  // Persist main column widths to localStorage
  $effect(() => {
    const w = mainColumnWidths;
    try { localStorage.setItem(MAIN_COL_WIDTHS_KEY, JSON.stringify(w)); } catch {}
  });

  // Init main column visibility and widths from localStorage
  loadMainColumnVis();
  loadMainColumnWidths();

  onMount(async () => { await load(); loading = false; });

  onDestroy(() => {
    if (mainResizing) {
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    }
    mainResizing = null;
    mainDragIndicator = null;
  });

  async function load() {
    try { watchlists.set(await WatchlistsAPI.list()); } catch {}
  }

  function resetForm() {
    form = { name: '', query: '', interval_minutes: 600, providers: [], min_size: '', max_size: '', notify_enabled: true, auto_enqueue: false, enabled: true };
    editingId = null;
  }

  function startEdit(w) {
    editingId = w.id;
    // Scroll to the edit form at the top of the page, highlight it, and focus the query input
    focusEditForm(formCard, queryInput, (v) => { formHighlight = v; });
    form = {
      name: w.name || '',
      query: w.query || '',
      interval_minutes: w.interval_minutes || 60,
      providers: w.providers || [],
      min_size: w.min_size || '',
      max_size: w.max_size || '',
      notify_enabled: w.notify_enabled !== false,
      auto_enqueue: w.auto_enqueue || false,
      enabled: w.enabled !== false,
    };
  }

  async function save() {
    if (!form.name.trim() || !form.query.trim()) return addToast(get(t)('wl.nameQueryRequired'), 'warning');
    // @ts-ignore - svelte-check type inference conflict
    const payload = { ...form, name: form.name.trim(), query: form.query.trim(), interval_minutes: parseInt(form.interval_minutes) || 60 };
    try {
      if (editingId) {
        await WatchlistsAPI.update(editingId, payload);
        addToast(get(t)('wl.updated'), 'success');
      } else {
        await WatchlistsAPI.create(payload);
        addToast(get(t)('wl.created'), 'success');
      }
      resetForm();
      await load();
    } catch (e) { addToast(e.message, 'error'); }
  }

  let deleteTarget = $state(null);

  async function remove(id) {
    try { await WatchlistsAPI.remove(id); addToast(get(t)('wl.removed'), 'info'); await load(); }
    catch (e) { addToast(e.message, 'error'); }
  }

  async function confirmDelete() {
    const id = deleteTarget?.id;
    deleteTarget = null;
    if (id != null) await remove(id);
  }

  async function runWatchlist(id) {
    try {
      const result = await WatchlistsAPI.run(id);
      addToast(get(t)('wl.runComplete', { n: result?.new_packs?.length || 0 }), 'success');
      await load(); // reload to get updated results
    } catch (e) { addToast(e.message, 'error'); }
  }

  function goToSearch(w) {
    navigateToSearch(w.query, String(w.min_size || ''), String(w.max_size || ''));
  }

  async function downloadResult(item) {
    try {
      await DownloadsAPI.enqueue({
        pack_message: item.pack_message,
        bot: item.bot,
        server_address: item.server_address,
        channel: item.channel || '',
        filename: item.filename,
        file_size: item.size,
      });
      addToast(get(t)('wl.enqueued', { file: escapeHtml(item.filename) }), 'success');
    } catch (e) { addToast(e.message, 'error'); }
  }

  function openResultsModal(w) {
    const items = w.last_results || [];
    if (!items.length) return addToast(get(t)('wl.noResults'), 'info');
    // Sort: filename (asc, case-insensitive), size (asc), bot name (asc, case-insensitive)
    resultsItems = [...items].sort((a, b) => {
      const fnA = (a.filename || '').toLowerCase();
      const fnB = (b.filename || '').toLowerCase();
      if (fnA < fnB) return -1;
      if (fnA > fnB) return 1;
      const szA = a.size || 0;
      const szB = b.size || 0;
      if (szA !== szB) return szA - szB;
      const botA = (a.bot || '').toLowerCase();
      const botB = (b.bot || '').toLowerCase();
      if (botA < botB) return -1;
      if (botA > botB) return 1;
      return 0;
    });
    resultsFilterFilename = '';
    resultsFilterBot = '';
    resultsWatchlist = w;
    showResultsModal = true;
  }

  async function downloadAllResults() {
    for (const item of filteredResults) {
      await downloadResult(item);
    }
    addToast(get(t)('wl.downloadAllDone', { n: filteredResults.length }), 'success');
  }
</script>

<svelte:window
  onclick={() => { if (mainShowColumnPicker) mainShowColumnPicker = false; }}
  onmousemove={(e) => {
    if (mainResizing) {
      const delta = e.clientX - mainResizing.startX;
      mainColumnWidths[mainResizing.col] = Math.max(MAIN_MIN_COL_WIDTH, mainResizing.startWidth + delta);
      if (mainDragIndicator) mainDragIndicator.x = e.clientX;
    }
  }}
  onmouseup={endMainResize}
  onpointerup={endMainResize}
  onpointercancel={endMainResize}
/>

{#if mainDragIndicator}
  <div class="drag-guide-line" style="left:{mainDragIndicator.x}px;top:{mainDragIndicator.top}px;height:{mainDragIndicator.height}px"></div>
{/if}

<Modal title={$t('wl.resultsModal', { name: resultsWatchlist?.name || '', shown: filteredResults.length, total: resultsItems.length })} visible={showResultsModal} on:close={() => showResultsModal = false}>
  <div class="wl-filters" style="display:flex;gap:8px;margin-bottom:8px;align-items:center">
    <input class="form-input" style="flex:1" placeholder={$t('wl.filterFilename')} bind:value={resultsFilterFilename} />
    <input class="form-input" style="flex:1" placeholder={$t('wl.filterBot')} bind:value={resultsFilterBot} />
    <span class="text-sm text-muted" style="white-space:nowrap;display:flex;align-items:center">
      {filteredResults.length} / {resultsItems.length}
    </span>
  </div>
  <div class="table-container" style="max-height:500px;overflow-y:auto">
    <table>
      <thead><tr><th>{$t('common.file')}</th><th>{$t('common.bot')}</th><th>{$t('common.size')}</th><th>{$t('common.action')}</th></tr></thead>
      <tbody>
        {#each filteredResults as r}
          <tr>
            <td class="truncate" style="max-width:200px" title={r.filename || $t('common.unknown')}>{r.filename || $t('common.unknown')}</td>
            <td class="text-sm">{r.bot || '—'}</td>
            <td class="text-sm">{r.size ? (r.size / 1024 / 1024).toFixed(1) + ' MB' : '—'}</td>
            <td><button class="btn btn-sm btn-primary" onclick={() => downloadResult(r)} title={$t('common.download')}>⬇️</button></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <div class="flex gap-1 mt-1" style="justify-content:flex-end">
    <button class="btn btn-sm btn-primary" onclick={downloadAllResults}>{$t('wl.downloadAll', { n: filteredResults.length })}</button>
  </div>
</Modal>

<Modal title={$t('wl.deleteTitle')} visible={deleteTarget !== null} on:close={() => deleteTarget = null}>
  <p class="text-sm" style="margin:0; line-height:1.5;">{$t('wl.deleteConfirm', { name: deleteTarget?.name || '' })}</p>
  <div class="modal-actions">
    <button class="btn btn-ghost" onclick={() => deleteTarget = null}>{$t('common.cancel')}</button>
    <button class="btn btn-danger" onclick={confirmDelete}>{$t('common.delete')}</button>
  </div>
</Modal>

{#if loading}
  <div class="spinner"></div>
{:else}
  <div class="card mb-2" class:card-highlight={formHighlight} bind:this={formCard}>
    <div class="card-header">
      <span class="card-title">{editingId ? $t('wl.editTitle') : $t('wl.createTitle')}</span>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label class="form-label" for="wl-form-name">{$t('common.name')}</label>
        <input id="wl-form-name" class="form-input" bind:value={form.name} placeholder="e.g. Ubuntu ISOs Monitor" />
      </div>
      <div class="form-group">
        <label class="form-label" for="wl-form-query">{$t('common.query')}</label>
        <input id="wl-form-query" class="form-input" bind:value={form.query} bind:this={queryInput} placeholder="e.g. Ubuntu 24.04" />
      </div>
      <div class="form-group">
        <label class="form-label" for="wl-form-interval">{$t('wl.intervalMinutes')}</label>
        <input id="wl-form-interval" class="form-input" bind:value={form.interval_minutes} type="number" min="5" />
      </div>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label class="form-label" for="wl-form-min">{$t('common.minSize')}</label>
        <input id="wl-form-min" class="form-input" bind:value={form.min_size} placeholder={$t('common.optional')} />
      </div>
      <div class="form-group">
        <label class="form-label" for="wl-form-max">{$t('common.maxSize')}</label>
        <input id="wl-form-max" class="form-input" bind:value={form.max_size} placeholder={$t('common.optional')} />
      </div>
    </div>
    <div class="flex gap-2 mb-1" style="align-items:center">
      <label class="form-label" style="margin:0;display:flex;align-items:center;gap:0.4rem;cursor:pointer">
        <input type="checkbox" bind:checked={form.notify_enabled} /> {$t('preset.notify')}
      </label>
      <label class="form-label" style="margin:0;display:flex;align-items:center;gap:0.4rem;cursor:pointer">
        <input type="checkbox" bind:checked={form.auto_enqueue} /> {$t('preset.autoEnqueue')}
      </label>
      <label class="form-label" style="margin:0;display:flex;align-items:center;gap:0.4rem;cursor:pointer">
        <input type="checkbox" bind:checked={form.enabled} /> {$t('common.enabled')}
      </label>
    </div>
    <div class="btn-group">
      <button class="btn btn-primary" onclick={save}>{editingId ? $t('common.update') : $t('common.create')}</button>
      {#if editingId}<button class="btn btn-ghost" onclick={resetForm}>{$t('common.cancel')}</button>{/if}
    </div>
  </div>

  <div class="card">
    <div class="card-header"><span class="card-title">{$t('wl.activeN', { n: $watchlists.length })}</span>
      <div style="position:relative">
        <button class="btn btn-sm btn-ghost" onclick={(e) => { e.stopPropagation(); mainShowColumnPicker = !mainShowColumnPicker; }}>{$t('search.columns')}</button>
        {#if mainShowColumnPicker}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="column-picker" role="menu" tabindex="-1" style="right:0;min-width:160px" onclick={(e) => e.stopPropagation()} onkeydown={(e) => { if (e.key === 'Escape') mainShowColumnPicker = false; }}>
            {#each Object.keys(mainColumnVis) as col}
              <label class="column-picker-item">
                <input type="checkbox" checked={mainColumnVis[col]} onchange={() => toggleMainColumn(col)} />
                <span>{$t(MAIN_COL_LABELS[col])}</span>
              </label>
            {/each}
            <div class="column-picker-separator"></div>
            <button class="column-picker-item column-picker-action" onclick={(e) => { mainAutoFitAllColumns(e); mainShowColumnPicker = false; }}>{$t('search.autoFit')}</button>
            <button class="column-picker-item column-picker-action" onclick={() => { mainResetColumnWidths(); mainShowColumnPicker = false; }}>{$t('search.resetDefaults')}</button>
          </div>
        {/if}
      </div>
    </div>
    {#if $watchlists.length > 0}
      <div class="table-container">
        <table style="table-layout:fixed;width:100%" bind:this={mainTable}>
          <thead><tr>
            {#if mainColumnVis.name}<th role="button" tabindex="0" onclick={() => toggleSort('name')} onkeydown={(e) => { if (e.key === 'Enter') toggleSort('name'); }} style="cursor:pointer;user-select:none;width:{mainColumnWidths.name}px;position:relative">{$t('common.name')}{sortArrow('name')}
              <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <div class="resize-handle" role="separator" onmousedown={(e) => mainStartResize(e, 'name')} onclick={(e) => e.stopPropagation()} ondblclick={(e) => { e.stopPropagation(); mainAutoFitColumn(e, 'name'); }}></div>
            </th>{/if}
            {#if mainColumnVis.query}<th role="button" tabindex="0" onclick={() => toggleSort('query')} onkeydown={(e) => { if (e.key === 'Enter') toggleSort('query'); }} style="cursor:pointer;user-select:none;width:{mainColumnWidths.query}px;position:relative">{$t('common.query')}{sortArrow('query')}
              <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <div class="resize-handle" role="separator" onmousedown={(e) => mainStartResize(e, 'query')} onclick={(e) => e.stopPropagation()} ondblclick={(e) => { e.stopPropagation(); mainAutoFitColumn(e, 'query'); }}></div>
            </th>{/if}
            {#if mainColumnVis.interval}<th role="button" tabindex="0" onclick={() => toggleSort('interval')} onkeydown={(e) => { if (e.key === 'Enter') toggleSort('interval'); }} style="cursor:pointer;user-select:none;width:{mainColumnWidths.interval}px;position:relative">{$t('wl.interval')}{sortArrow('interval')}
              <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <div class="resize-handle" role="separator" onmousedown={(e) => mainStartResize(e, 'interval')} onclick={(e) => e.stopPropagation()} ondblclick={(e) => { e.stopPropagation(); mainAutoFitColumn(e, 'interval'); }}></div>
            </th>{/if}
            {#if mainColumnVis.last_run}<th role="button" tabindex="0" onclick={() => toggleSort('last_run')} onkeydown={(e) => { if (e.key === 'Enter') toggleSort('last_run'); }} style="cursor:pointer;user-select:none;width:{mainColumnWidths.last_run}px;position:relative">{$t('wl.lastRun')}{sortArrow('last_run')}
              <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <div class="resize-handle" role="separator" onmousedown={(e) => mainStartResize(e, 'last_run')} onclick={(e) => e.stopPropagation()} ondblclick={(e) => { e.stopPropagation(); mainAutoFitColumn(e, 'last_run'); }}></div>
            </th>{/if}
            {#if mainColumnVis.new}<th role="button" tabindex="0" onclick={() => toggleSort('new')} onkeydown={(e) => { if (e.key === 'Enter') toggleSort('new'); }} style="cursor:pointer;user-select:none;width:{mainColumnWidths.new}px;position:relative">{$t('wl.new')}{sortArrow('new')}
              <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <div class="resize-handle" role="separator" onmousedown={(e) => mainStartResize(e, 'new')} onclick={(e) => e.stopPropagation()} ondblclick={(e) => { e.stopPropagation(); mainAutoFitColumn(e, 'new'); }}></div>
            </th>{/if}
            {#if mainColumnVis.actions}<th style="width:{mainColumnWidths.actions}px;position:relative">{$t('common.actions')}
              <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <div class="resize-handle" role="separator" onmousedown={(e) => mainStartResize(e, 'actions')} ondblclick={(e) => { e.stopPropagation(); mainAutoFitColumn(e, 'actions'); }}></div>
            </th>{/if}
          </tr></thead>
          <tbody>
            {#each sortedWatchlists as w}
              <tr>
                {#if mainColumnVis.name}<td><strong>{w.name}</strong></td>{/if}
                {#if mainColumnVis.query}<td><span class="text-sm" role="button" tabindex="0" onclick={() => goToSearch(w)} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goToSearch(w); } }} style="font-family:monospace;background:var(--bg-tertiary);padding:0.1rem 0.3rem;border-radius:4px;cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px"                  title={$t('wl.clickToSearch')}>{w.query}</span></td>{/if}
                {#if mainColumnVis.interval}<td class="text-sm">{w.interval_minutes || 60}m</td>{/if}
                {#if mainColumnVis.last_run}<td class="text-sm text-muted">{w.last_checked_at ? new Date(w.last_checked_at).toLocaleString() : $t('wl.never')}</td>{/if}
                {#if mainColumnVis.new}<td class="text-sm" role="button" tabindex="0" onclick={() => (w.last_results?.length || 0) > 0 && openResultsModal(w)} onkeydown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && (w.last_results?.length || 0) > 0) { e.preventDefault(); openResultsModal(w); } }} style="cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px" title={$t('wl.clickToView')}>{w.last_results?.length || 0}</td>{/if}
                {#if mainColumnVis.actions}<td>
                  <div class="btn-group">
                    <button class="btn btn-sm btn-primary" onclick={() => runWatchlist(w.id)} title={$t('wl.runNow')}>▶️</button>
                    {#if (w.last_results?.length || 0) > 0}
                      <button class="btn btn-sm btn-ghost" onclick={() => openResultsModal(w)} title={$t('wl.results')}>📋</button>
                    {/if}
                    <button class="btn btn-sm btn-ghost" onclick={() => startEdit(w)}>✏️</button>
                    <button class="btn btn-sm btn-ghost" onclick={() => deleteTarget = w}>🗑️</button>
                  </div>
                </td>{/if}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else}
      <div class="empty-state">
        <div class="empty-state-text">{$t('wl.noWatchlists')}</div>
        <div class="empty-state-sub">{$t('wl.noWatchlistsSub')}</div>
      </div>
    {/if}
  </div>
{/if}
