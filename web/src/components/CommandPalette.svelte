<script>
  import { t } from '../lib/i18n.js';

  let { visible = false, commands = [], onSelect } = $props();

  let query = $state('');
  let inputEl = $state(null);
  let activeIndex = $state(0);

  // Reset state and focus the input whenever the palette opens.
  $effect(() => {
    if (visible) {
      query = '';
      activeIndex = 0;
      queueMicrotask(() => inputEl?.focus());
    }
  });

  // Simple fuzzy filter: case-insensitive substring on label + keywords.
  let filtered = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(c =>
      (c.label || '').toLowerCase().includes(q) ||
      (c.keywords || '').toLowerCase().includes(q)
    );
  });

  function select(cmd) {
    if (onSelect) onSelect(cmd);
  }

  function onKeydown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      select({ action: 'close' });
      return;
    }
    if (filtered.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = (activeIndex + 1) % filtered.length;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      select(filtered[activeIndex]);
    }
  }
</script>

{#if visible}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="palette-overlay" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) select({ action: 'close' }); }}>
    <div class="palette" role="dialog" aria-modal="true">
      <input
        class="palette-input"
        bind:this={inputEl}
        bind:value={query}
        onkeydown={onKeydown}
        placeholder={$t('palette.placeholder')}
        aria-label={$t('palette.aria')}
        autocomplete="off"
        spellcheck="false"
      />
      <ul class="palette-list" role="listbox">
        {#each filtered as cmd, i (cmd)}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li
            class="palette-item"
            class:active={i === activeIndex}
            role="option"
            aria-selected={i === activeIndex}
            onclick={() => select(cmd)}
            onmousemove={() => { activeIndex = i; }}
          >
            <span class="palette-icon">{cmd.icon || '•'}</span>
            <span class="palette-label">{cmd.label}</span>
            {#if cmd.hint}
              <span class="palette-hint">{cmd.hint}</span>
            {/if}
          </li>
        {:else}
          <li class="palette-empty">{$t('palette.empty')}</li>
        {/each}
      </ul>
    </div>
  </div>
{/if}

<style>
  .palette-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 15vh;
    z-index: 10200;
    backdrop-filter: blur(3px);
    animation: paletteFade 0.15s ease;
  }
  .palette {
    width: min(560px, 92vw);
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-xl);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
    animation: paletteSlide 0.15s ease;
  }
  .palette-input {
    width: 100%;
    border: none;
    outline: none;
    background: var(--bg-primary);
    color: var(--text-primary);
    padding: 0.9rem 1.1rem;
    font-size: 1rem;
    border-bottom: 1px solid var(--border-color);
  }
  .palette-list {
    list-style: none;
    margin: 0;
    padding: 0.4rem;
    max-height: 45vh;
    overflow-y: auto;
  }
  .palette-item {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.55rem 0.7rem;
    border-radius: var(--radius);
    cursor: pointer;
    color: var(--text-secondary);
    font-size: 0.9rem;
  }
  .palette-item.active {
    background: var(--accent-glow);
    color: var(--accent-light);
  }
  .palette-icon {
    width: 1.4rem;
    text-align: center;
    flex-shrink: 0;
    font-size: 1rem;
  }
  .palette-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .palette-hint {
    font-size: 0.7rem;
    color: var(--text-muted);
    flex-shrink: 0;
  }
  .palette-empty {
    padding: 0.9rem;
    text-align: center;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  @keyframes paletteFade { from { opacity: 0; } to { opacity: 1; } }
  @keyframes paletteSlide { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: translateY(0); } }
</style>
