<script>
  import { onMount } from 'svelte';
  import { providers } from '../lib/stores.js';
  import { ProvidersAPI } from '../lib/api.js';
  import { addToast } from '../lib/stores.js';
  import { t } from '../lib/i18n.js';
  import { get } from 'svelte/store';

  let loading = $state(true);

  onMount(async () => { await load(); loading = false; });

  async function load() {
    try {
      const data = await ProvidersAPI.list();
      // Backend returns { states: [...], insights: [...] }
      // Merge them for display
      const states = data?.states || [];
      const insights = data?.insights || [];
      
      // Merge states with insights by name
      const merged = states.map(state => {
        const insight = insights.find(i => i.name === state.name);
        return {
          name: state.name,
          status: state.status,
          enabled: insight?.enabled !== false,
          latency_ms: state.latency_ms || insight?.avg_latency_ms_24h,
          result_count: insight?.successes_24h || 0,
        };
      });
      
      providers.set(merged);
    } catch (e) {
      console.error('Failed to load providers:', e);
    }
  }

  async function toggleProvider(name, enabled) {
    try {
      await ProvidersAPI.toggle(name, enabled);
      addToast(enabled ? get(t)('prov.enabledToast', { name }) : get(t)('prov.disabledToast', { name }), enabled ? 'success' : 'info');
      await load();
    } catch (e) { addToast(e.message, 'error'); }
  }

  let ok = $derived($providers.filter(p => p.status === 'ok' || p.status === 'healthy'));
  let failing = $derived($providers.filter(p => p.status !== 'ok' && p.status !== 'healthy' && p.status !== 'disabled'));
</script>

{#if loading}
  <div class="spinner"></div>
{:else}
  <div class="stats-grid" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">
    <div class="stat-card">
      <div class="stat-label">{$t('prov.total')}</div>
      <div class="stat-value">{$providers.length}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">{$t('prov.healthy')}</div>
      <div class="stat-value success">{ok.length}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">{$t('prov.issues')}</div>
      <div class="stat-value" class:danger={failing.length > 0}>{failing.length}</div>
    </div>
  </div>

  <div class="card">
    <div class="card-header"><span class="card-title">{$t('prov.status')}</span></div>
    {#if $providers.length > 0}
      <div class="table-container">
        <table>
          <thead><tr><th>{$t('prov.provider')}</th><th>{$t('common.status')}</th><th>{$t('common.enabled')}</th><th>{$t('prov.latency')}</th><th>{$t('prov.results')}</th><th>{$t('common.actions')}</th></tr></thead>
          <tbody>
            {#each $providers as p}
              <tr>
                <td><strong>{p.name}</strong></td>
                <td>
                  {#if p.enabled === false}
                    <span class="text-muted">—</span>
                  {:else}
                    <span class="badge" class:badge-ok={p.status === 'ok' || p.status === 'healthy'} class:badge-danger={p.status !== 'ok' && p.status !== 'healthy'}>
                      <span class="badge-dot"></span>{p.status || $t('common.unknown')}
                    </span>
                  {/if}
                </td>
                <td>
                  <span class="badge" class:badge-ok={p.enabled !== false} class:badge-warning={p.enabled === false}>
                    {p.enabled !== false ? $t('common.yes') : $t('common.no')}
                  </span>
                </td>
                <td class="text-sm">{p.latency_ms ? `${p.latency_ms}ms` : '—'}</td>
                <td class="text-sm">{p.result_count || p.total_results || 0}</td>
                <td>
                  <button class="btn btn-sm" class:btn-success={p.enabled === false} class:btn-warning={p.enabled !== false}
                    onclick={() => toggleProvider(p.name, p.enabled === false)}>
                    {p.enabled !== false ? $t('prov.disable') : $t('prov.enable')}
                  </button>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else}
      <div class="empty-state">
        <div class="empty-state-text">{$t('prov.noProviders')}</div>
      </div>
    {/if}
  </div>
{/if}
