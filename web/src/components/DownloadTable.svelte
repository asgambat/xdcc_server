<script>
  import { t } from '../lib/i18n.js';

  let { items = [], selectedDownloads, toggleDownload, toggleSelectAll, formatBytes, formatSpeed, formatETA, statusBadge, showSelect = true, onPause, onResume, onRetry, onRemove, onMoveUp, onMoveDown, onMoveTo } = $props();

  // HTML5 drag & drop state for queue reordering (queued/paused rows only).
  let dragId = $state(null);
  let dragOverId = $state(null);

  function handlePause(id) { onPause?.(id); }
  function handleResume(id) { onResume?.(id); }
  function handleRetry(id) { onRetry?.(id); }
  function handleRemove(id) { onRemove?.(id); }
  function handleMoveUp(id) { onMoveUp?.(id); }
  function handleMoveDown(id) { onMoveDown?.(id); }

  function isOrderable(item) {
    return item.status === 'queued' || item.status === 'paused';
  }

  function handleDragStart(id) { dragId = id; }
  function handleDragEnd() { dragId = null; dragOverId = null; }
  function handleDragOver(id, e) {
    if (dragId && dragId !== id) {
      e.preventDefault(); // allow drop
      dragOverId = id;
    }
  }
  function handleDrop(id) {
    if (dragId && dragId !== id) onMoveTo?.(dragId, id);
    dragId = null;
    dragOverId = null;
  }
</script>

<style>
  tr.dragging {
    opacity: 0.4;
  }
  tr.drag-over {
    outline: 2px dashed var(--accent);
    outline-offset: -2px;
  }

  .download-card {
    background: var(--bg-card);
    border: 1px solid var(--border-color);
    border-radius: var(--radius);
    padding: 1rem;
    margin-bottom: 0.75rem;
  }
  .card-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem; }
  .card-row:last-child { margin-bottom: 0; }
  .mobile-only { display: none; }

  @media (max-width: 600px) {
    .table-container table { display: none; }
    .mobile-only { display: block; }
  }
  @media (max-width: 400px) {
    .download-card { padding: 0.75rem; }
  }
</style>

{#if items.length > 0}
  <div class="table-container">
    <table>
      <thead>
        <tr>
          {#if showSelect}
            <th class="checkbox-cell">
              <input type="checkbox" onchange={toggleSelectAll} checked={items.length > 0 && items.every(d => selectedDownloads?.has(d.id))} />
            </th>
          {/if}
          <th>{$t('common.file')}</th>
          <th>{$t('common.bot')}</th>
          <th>{$t('common.size')}</th>
          <th>{$t('common.progress')}</th>
          <th>{$t('common.speed')}</th>
          <th>{$t('common.eta')}</th>
          <th>{$t('common.actions')}</th>
        </tr>
      </thead>
      <tbody>
        {#each items as item (item.id)}
          <tr
            draggable={isOrderable(item)}
            class:dragging={dragId === item.id}
            class:drag-over={dragOverId === item.id && dragId !== item.id}
            ondragstart={() => isOrderable(item) && handleDragStart(item.id)}
            ondragend={handleDragEnd}
            ondragover={(e) => handleDragOver(item.id, e)}
            ondrop={() => handleDrop(item.id)}
          >
            {#if showSelect}
              <td class="checkbox-cell">
                <input type="checkbox" checked={selectedDownloads?.has(item.id)} onchange={() => toggleDownload(item.id)} />
              </td>
            {/if}
            <td class="truncate" style="max-width:200px" title={item.filename}>{item.filename || $t('common.unknown')}</td>
            <td>{item.bot || '—'}</td>
            <td class="text-sm">{formatBytes(item.file_size)}</td>
            <td style="min-width:120px">
              {#if item.status === 'downloading'}
                <div class="text-sm" style="display:flex;justify-content:space-between">
                  <span>{formatBytes(item.progress_bytes)} / {formatBytes(item.file_size)}</span>
                  <span>{item.file_size > 0 ? Math.round((item.progress_bytes / item.file_size) * 100) : 0}%</span>
                </div>
                <div class="progress-bar">
                  <div class="progress-fill" style="width:{item.file_size > 0 ? Math.min(100, (item.progress_bytes / item.file_size) * 100) : 0}%"></div>
                </div>
              {:else}
                <span class="badge badge-{statusBadge(item.status).cls}"><span class="badge-dot"></span>{item.status}</span>
              {/if}
            </td>
            <td class="text-sm">{formatSpeed(item.speed_bps)}</td>
            <td class="text-sm">{formatETA(item.file_size - item.progress_bytes, item.speed_bps)}</td>
            <td>
              <div class="btn-group">
                {#if item.status === 'queued' || item.status === 'paused'}
                  <button class="btn btn-icon" onclick={() => handleMoveUp(item.id)} title={$t('dt.moveUp')}>↑</button>
                  <button class="btn btn-icon" onclick={() => handleMoveDown(item.id)} title={$t('dt.moveDown')}>↓</button>
                {/if}
                {#if item.status === 'downloading'}
                  <button class="btn btn-icon" onclick={() => handlePause(item.id)} title={$t('common.pause')}>⏸</button>
                {/if}
                {#if item.status === 'paused'}
                  <button class="btn btn-icon" onclick={() => handleResume(item.id)} title={$t('common.resume')}>▶</button>
                {/if}
                {#if ['failed', 'skipped_existing', 'completed'].includes(item.status)}
                  <button class="btn btn-icon" onclick={() => handleRetry(item.id)} title={$t('common.retry')}>🔄</button>
                {/if}
                <button class="btn btn-icon" onclick={() => handleRemove(item.id)} title={$t('common.remove')}>🗑️</button>
              </div>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>

    <div class="mobile-only">
      {#each items as item (item.id)}
        <div class="download-card">
          <div class="card-row">
            <div style="display:flex; align-items:center; gap:0.5rem; min-width:0; overflow:hidden">
              {#if showSelect}
                <input type="checkbox" checked={selectedDownloads?.has(item.id)} onchange={() => toggleDownload(item.id)} />
              {/if}
              <strong class="truncate" style="min-width:0">{item.filename || $t('common.unknown')}</strong>
            </div>
            <button class="btn btn-icon" onclick={() => handleRemove(item.id)} title={$t('common.remove')}>🗑️</button>
          </div>
          <div class="card-row">
            <span class="text-sm">{$t('common.bot')}: {item.bot || '—'}</span>
            <span class="text-sm">{formatBytes(item.file_size)}</span>
          </div>
          <div style="margin: 0.5rem 0;">
            {#if item.status === 'downloading'}
              <div class="progress-bar">
                <div class="progress-fill" style="width:{item.file_size > 0 ? Math.min(100, (item.progress_bytes / item.file_size) * 100) : 0}%"></div>
              </div>
            {:else}
              <span class="badge badge-{statusBadge(item.status).cls}">{item.status}</span>
            {/if}
          </div>
          <div class="card-row">
            <span class="text-sm">{formatSpeed(item.speed_bps)} | {formatETA(item.file_size - item.progress_bytes, item.speed_bps)}</span>
            <div class="btn-group">
                {#if item.status === 'downloading'}
                  <button class="btn btn-icon" onclick={() => handlePause(item.id)} title={$t('common.pause')}>⏸</button>
                {:else if item.status === 'paused'}
                  <button class="btn btn-icon" onclick={() => handleResume(item.id)} title={$t('common.resume')}>▶</button>
                {:else if ['failed', 'skipped_existing', 'completed'].includes(item.status)}
                  <button class="btn btn-icon" onclick={() => handleRetry(item.id)} title={$t('common.retry')}>🔄</button>
                {/if}
            </div>
          </div>
        </div>
      {/each}
    </div>
  </div>
{/if}
