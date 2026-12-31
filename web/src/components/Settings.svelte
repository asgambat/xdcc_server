<script>
  import { onMount } from 'svelte';
  import { config, theme } from '../lib/stores.js';
  import { SystemAPI } from '../lib/api.js';
  import { addToast } from '../lib/stores.js';
  import { t, lang, setLang } from '../lib/i18n.js';
  import { get } from 'svelte/store';
  import Modal from './Modal.svelte';

  let loading = $state(true);
  let configLoadFailed = $state(false);
  let loadingConfig = $state(false); // prevents concurrent loadConfig() calls
  let activeTab = $state('form'); // 'form' | 'advanced'

  // ── Form tab state ──
  let editing = $state(false);
  let formIrcNick = $state('');
  let formHttpPort = $state(8080);
  let formBindAddr = $state('127.0.0.1');
  let formMaxParallel = $state(5);
  let formMaxRateBPS = $state(0);
  let formConflictPolicy = $state('skip');
  let formFailFallback = $state('suggest_only');
  let formDestDir = $state('./downloads/complete');
  let formTempDir = $state('./downloads/tmp');
  let formLogLevel = $state('info');
  let formThemeDark = $state(true);

  // ── Advanced tab state ──
  let yamlContent = $state('');
  let yamlDirty = $state(false);

  // ── Other state ──
  let exportData = $state('');
  let showExportModal = $state(false);

  onMount(async () => {
    console.log('[Settings] onMount called, loading config...');
    await loadConfig();
    loading = false;
    console.log('[Settings] onMount complete, $config:', $config ? 'set' : 'null', 'formIrcNick:', formIrcNick);
  });

  function populateFormFromConfig(cfg) {
    console.log('[Settings] populateFormFromConfig called, cfg:', cfg ? 'set' : 'null/undefined');
    formIrcNick = cfg?.irc?.nickname || 'xdcc-user';
    formHttpPort = cfg?.http?.port || 8080;
    formBindAddr = cfg?.http?.bind_address || '127.0.0.1';
    formMaxParallel = cfg?.download?.max_parallel_total ?? 5;
    formMaxRateBPS = cfg?.download?.max_rate_bps ?? 0;
    formConflictPolicy = cfg?.download?.conflict_policy || 'skip';
    formFailFallback = cfg?.download?.fail_fallback || 'suggest_only';
    formDestDir = cfg?.download?.dest_dir || './downloads/complete';
    formTempDir = cfg?.download?.temp_dir || './downloads/tmp';
    formLogLevel = cfg?.logging?.level || 'info';
    formThemeDark = cfg?.ui?.theme !== 'light';
  }

  async function loadConfig() {
    console.log('[Settings] loadConfig called, current $config:', $config ? 'set' : 'null');
    try {
      console.log('[Settings] Calling SystemAPI.config()...');
      const cfg = await SystemAPI.config();
      console.log('[Settings] SystemAPI.config() returned:', cfg ? typeof cfg : 'null/undefined', cfg ? JSON.stringify(cfg).substring(0, 200) : 'N/A');
      // Accept any truthy object returned from the API
      if (cfg && typeof cfg === 'object') {
        console.log('[Settings] Setting config store and populating form');
        config.set(cfg);
        populateFormFromConfig(cfg);
        configLoadFailed = false;
        console.log('[Settings] After set: $config.irc.nickname =', $config?.irc?.nickname);
      } else {
        console.warn('[Settings] loadConfig returned non-object cfg:', cfg);
        configLoadFailed = true;
        addToast(get(t)('settings.invalidResponse'), 'error');
      }
    } catch (e) {
      console.error('[Settings] loadConfig failed:', e.message);
      configLoadFailed = true;
      addToast(get(t)('settings.loadFailed', { msg: e.message }), 'error');
    }
  }

  async function loadRawYAML() {
    try {
      yamlContent = await SystemAPI.rawConfig();
      yamlDirty = false;
    } catch (e) { addToast(get(t)('settings.loadRawFailed', { msg: e.message }), 'error'); }
  }

  // ── Form tab actions ──
  function startEdit() {
    populateFormFromConfig($config);
    editing = true;
  }

  async function saveForm() {
    try {
      // Build full config by merging form edits into the current config.
      // The backend unmarshals into a blank Config struct, so all required
      // fields must be present.
      const themeStr = formThemeDark ? 'dark' : 'light';
      const current = $config || {};
      const fullConfig = {
        ...current,
        irc: { ...current.irc, nickname: formIrcNick },
        http: { ...current.http, port: formHttpPort, bind_address: formBindAddr },
        download: {
          ...current.download,
          max_parallel_total: formMaxParallel,
          max_rate_bps: formMaxRateBPS,
          conflict_policy: formConflictPolicy,
          fail_fallback: formFailFallback,
          dest_dir: formDestDir,
          temp_dir: formTempDir,
        },
        logging: { ...current.logging, level: formLogLevel },
        ui: { ...current.ui, theme: themeStr },
      };
      await SystemAPI.updateConfig(fullConfig);
      config.set(fullConfig);
      editing = false;
      addToast(get(t)('settings.configSaved'), 'success');
    } catch (e) { addToast(get(t)('settings.saveFailed', { msg: e.message }), 'error'); }
  }

  // ── Advanced tab actions ──
  function onYAMLInput() { yamlDirty = true; }

  async function saveYAML() {
    try {
      await SystemAPI.updateRawConfig(yamlContent);
      yamlDirty = false;
      // Reload the structured config to keep stores in sync
      await loadConfig();
      addToast(get(t)('settings.configSavedBackup'), 'success');
    } catch (e) { addToast(get(t)('settings.saveFailed', { msg: e.message }), 'error'); }
  }

  // ── Theme toggle ──
  async function toggleTheme() {
    const newTheme = $theme === 'dark' ? 'light' : 'dark';
    theme.set(newTheme);
    formThemeDark = newTheme === 'dark';
    localStorage.setItem('xdcc-theme', newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
    try {
      // Use the dedicated theme endpoint — does not validate the full config.
      await SystemAPI.updateTheme(newTheme);
    } catch (e) {
      addToast(get(t)('settings.themeFailed', { msg: e.message }), 'warning');
    }
  }

  // ── Data management ──
  async function doExport() {
    try {
      const data = await SystemAPI.exportData();
      exportData = JSON.stringify(data, null, 2);
      showExportModal = true;
      addToast(get(t)('settings.exportReady'), 'success');
    } catch (e) { addToast(e.message, 'error'); }
  }

  async function doImport() {
    const text = prompt(get(t)('settings.pasteExportPrompt'));
    if (!text) return;
    try {
      const parsed = JSON.parse(text);
      await SystemAPI.importData(parsed);
      addToast(get(t)('settings.importOk'), 'success');
    } catch (e) { addToast(get(t)('settings.importFailed', { msg: e.message }), 'error'); }
  }

  async function resetSetup() {
    if (!confirm(get(t)('settings.resetConfirm'))) return;
    try {
      await SystemAPI.bootstrap({ address: 'irc.rizon.net', port: 6667, channels: ['#linux'] });
      addToast(get(t)('settings.setupReset'), 'success');
    } catch (e) { addToast(e.message, 'error'); }
  }
</script>

{#if loading}
  <div class="spinner"></div>
{:else if configLoadFailed}
  <div class="card">
    <div class="card-header"><span class="card-title">{$t('settings.unavailable')}</span></div>
    <p class="text-sm text-muted mb-1">
      {$t('settings.unavailableMsg')}
    </p>
    <p class="text-sm text-muted mb-1">
      {$t('settings.unavailableMsg2')}
    </p>
    <button class="btn" onclick={loadConfig}>{$t('settings.tryAgain')}</button>
  </div>
{:else}
  <div class="card mb-2">
    <div class="card-header"><span class="card-title">{$t('settings.appearance')}</span></div>
    <div class="flex gap-1" style="align-items:center">
      <span class="text-sm">{$t('settings.theme')}</span>
      <button class="btn" onclick={toggleTheme}>
        {$theme === 'dark' ? $t('settings.lightMode') : $t('settings.darkMode')}
      </button>
    </div>
    <div class="flex gap-1 mt-1" style="align-items:center">
      <span class="text-sm">{$t('settings.language')}</span>
      <button class="btn" class:btn-primary={$lang === 'en'} onclick={() => setLang('en')}>{$t('settings.languageEn')}</button>
      <button class="btn" class:btn-primary={$lang === 'it'} onclick={() => setLang('it')}>{$t('settings.languageIt')}</button>
    </div>
  </div>

  <!-- ── Configuration tabs ── -->
  <div class="card mb-2">
    <div class="card-header">
      <span class="card-title">{$t('settings.configuration')}</span>
      <div class="btn-group">
        {#if editing}
          <button class="btn btn-sm btn-primary" onclick={saveForm}>{$t('common.save')}</button>
          <button class="btn btn-sm btn-ghost" onclick={() => { editing = false; loadConfig(); }}>{$t('common.cancel')}</button>
        {:else}
          <button class="btn btn-sm btn-primary" onclick={startEdit}>{$t('common.edit')}</button>
          <button class="btn btn-sm btn-ghost" onclick={loadConfig}>{$t('common.refresh')}</button>
        {/if}
      </div>
    </div>

    <!-- Tab selector -->
    <div class="tab-bar">
      <button class="tab-btn" class:active={activeTab === 'form'} onclick={() => { activeTab = 'form'; if (!$config && !loadingConfig) { loadingConfig = true; loadConfig().finally(() => loadingConfig = false); } }}>{$t('settings.formTab')}</button>
      <button class="tab-btn" class:active={activeTab === 'advanced'} onclick={() => { activeTab = 'advanced'; if (!yamlContent) loadRawYAML(); }}>{$t('settings.advancedTab')}</button>
    </div>

    <!-- ── Tab: Form ── -->
    {#if activeTab === 'form'}
      <div class="tab-content">
        {#if editing}
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label" for="f-irc-nick">{$t('settings.ircNick')}</label>
              <input class="form-input" id="f-irc-nick" bind:value={formIrcNick} placeholder="xdcc-user" />
            </div>
            <div class="form-group">
              <label class="form-label" for="f-http-port">{$t('settings.httpPort')}</label>
              <input class="form-input" id="f-http-port" type="number" min="1" max="65535" bind:value={formHttpPort} />
            </div>
            <div class="form-group">
              <label class="form-label" for="f-bind-addr">{$t('settings.bindAddr')}</label>
              <input class="form-input" id="f-bind-addr" bind:value={formBindAddr} placeholder="127.0.0.1" />
            </div>
            <div class="form-group">
              <label class="form-label" for="f-max-parallel">{$t('settings.maxParallel')}</label>
              <input class="form-input" id="f-max-parallel" type="number" min="1" max="50" bind:value={formMaxParallel} />
            </div>
            <div class="form-group">
              <label class="form-label" for="f-max-rate">{$t('settings.maxRate')}</label>
              <input class="form-input" id="f-max-rate" type="number" min="0" bind:value={formMaxRateBPS} placeholder={$t('settings.maxRatePlaceholder')} />
            </div>
            <div class="form-group">
              <label class="form-label" for="f-conflict">{$t('settings.conflictPolicy')}</label>
              <select class="form-input" id="f-conflict" bind:value={formConflictPolicy}>
                <option value="skip">Skip</option>
                <option value="overwrite">Overwrite</option>
                <option value="rename">Rename</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="f-fallback">{$t('settings.failFallback')}</label>
              <select class="form-input" id="f-fallback" bind:value={formFailFallback}>
                <option value="suggest_only">Suggest Only</option>
                <option value="auto_retry_best">Auto Retry Best</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="f-dest">{$t('settings.destDir')}</label>
              <input class="form-input" id="f-dest" bind:value={formDestDir} placeholder="./downloads/complete" />
            </div>
            <div class="form-group">
              <label class="form-label" for="f-tmp">{$t('settings.tempDir')}</label>
              <input class="form-input" id="f-tmp" bind:value={formTempDir} placeholder="./downloads/tmp" />
            </div>
            <div class="form-group">
              <label class="form-label" for="f-loglevel">{$t('settings.logLevel')}</label>
              <select class="form-input" id="f-loglevel" bind:value={formLogLevel}>
                <option value="debug">Debug</option>
                <option value="info">Info</option>
                <option value="warn">Warn</option>
                <option value="error">Error</option>
              </select>
            </div>
          </div>
        {:else}
          <!-- Display mode: use reactive config store values directly, fall back to form state if available -->
          <div class="form-grid">
            <div class="form-group"><span class="form-label">{$t('settings.ircNick')}</span><span class="text-sm">{$config?.irc?.nickname || formIrcNick || '—'}</span></div>
            <div class="form-group"><span class="form-label">{$t('settings.httpPort')}</span><span class="text-sm">{$config?.http?.port ?? formHttpPort ?? '—'}</span></div>
            <div class="form-group"><span class="form-label">{$t('settings.bindAddr')}</span><span class="text-sm">{$config?.http?.bind_address || formBindAddr || '—'}</span></div>
            <div class="form-group"><span class="form-label">{$t('settings.maxParallel')}</span><span class="text-sm">{$config?.download?.max_parallel_total ?? formMaxParallel ?? '—'}</span></div>
            <div class="form-group"><span class="form-label">{$t('settings.maxRate')}</span><span class="text-sm">{$config?.download?.max_rate_bps ?? formMaxRateBPS ?? '—'}</span></div>
            <div class="form-group"><span class="form-label">{$t('settings.conflictPolicy')}</span><span class="text-sm">{$config?.download?.conflict_policy || formConflictPolicy || '—'}</span></div>
            <div class="form-group"><span class="form-label">{$t('settings.failFallback')}</span><span class="text-sm">{$config?.download?.fail_fallback || formFailFallback || '—'}</span></div>
            <div class="form-group"><span class="form-label">{$t('settings.destDir')}</span><span class="text-sm">{$config?.download?.dest_dir || formDestDir || '—'}</span></div>
            <div class="form-group"><span class="form-label">{$t('settings.tempDir')}</span><span class="text-sm">{$config?.download?.temp_dir || formTempDir || '—'}</span></div>
            <div class="form-group"><span class="form-label">{$t('settings.logLevel')}</span><span class="text-sm">{$config?.logging?.level || formLogLevel || '—'}</span></div>
          </div>
        {/if}
      </div>
    {:else}
      <!-- ── Tab: Advanced (YAML) ── -->
      <div class="tab-content">
        <p class="text-xs text-muted mb-1">
          {$t('settings.yamlWarning')}
        </p>
        <textarea
          class="form-input yaml-editor"
          bind:value={yamlContent}
          oninput={onYAMLInput}
          spellcheck="false"
          placeholder={$t('settings.loadingRaw')}
        ></textarea>
        <div class="flex" style="justify-content:flex-end;margin-top:0.5rem">
          <button class="btn btn-sm btn-ghost" onclick={loadRawYAML}>{$t('settings.reload')}</button>
          <button class="btn btn-sm btn-primary" onclick={saveYAML} disabled={!yamlDirty}>
            {$t('settings.saveToDisk')}
          </button>
        </div>
      </div>
    {/if}
  </div>

  <!-- ── Data Management ── -->
  <div class="card mb-2">
    <div class="card-header"><span class="card-title">{$t('settings.dataManagement')}</span></div>
    <div class="btn-group">
      <button class="btn btn-sm btn-primary" onclick={doExport}>{$t('settings.export')}</button>
      <button class="btn btn-sm btn-warning" onclick={doImport}>{$t('settings.import')}</button>
    </div>
  </div>

  <Modal title={$t('settings.exportData')} visible={showExportModal} on:close={() => showExportModal = false}>
    <pre style="max-height:300px;overflow:auto;background:var(--bg-input);padding:0.75rem;border-radius:var(--radius);font-size:0.8rem">{exportData}</pre>
    <div class="modal-actions">
      <button class="btn btn-sm btn-primary" onclick={() => navigator.clipboard.writeText(exportData)}>{$t('settings.copy')}</button>
    </div>
  </Modal>

  <!-- ── Danger Zone ── -->
  <div class="card">
    <div class="card-header"><span class="card-title">{$t('settings.dangerZone')}</span></div>
    <p class="text-sm text-muted mb-1">{$t('settings.dangerZoneMsg')}</p>
    <button class="btn btn-sm btn-danger" onclick={resetSetup}>{$t('settings.resetSetup')}</button>
  </div>
{/if}

<style>
  .tab-bar {
    display: flex;
    border-bottom: 1px solid var(--border-color);
    margin-bottom: 0.75rem;
  }
  .tab-btn {
    background: none;
    border: none;
    padding: 0.5rem 1rem;
    cursor: pointer;
    font-size: 0.85rem;
    color: var(--text-secondary);
    border-bottom: 2px solid transparent;
    transition: all 0.15s;
  }
  .tab-btn:hover { color: var(--text-primary); }
  .tab-btn.active {
    color: var(--color-primary);
    border-bottom-color: var(--color-primary);
  }
  .tab-content { padding: 0; }
  .form-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.75rem;
  }
  @media (max-width: 600px) { .form-grid { grid-template-columns: 1fr; } }
  .form-group { display: flex; flex-direction: column; gap: 0.25rem; }
  .form-label { font-size: 0.75rem; font-weight: 600; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.05em; }
  .yaml-editor {
    min-height: 400px;
    font-family: 'SF Mono', 'Fira Code', 'Cascadia Code', monospace;
    font-size: 0.8rem;
    line-height: 1.5;
    tab-size: 2;
    resize: vertical;
  }
</style>
