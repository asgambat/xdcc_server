import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/svelte';
import ConnectionStatus from './ConnectionStatus.svelte';
import { sseStatus } from '../lib/stores.js';

describe('ConnectionStatus', () => {
  beforeEach(() => {
    sseStatus.set('disconnected');
  });

  afterEach(() => {
    // Explicit cleanup: auto-cleanup only runs when vitest globals are
    // enabled, and this project keeps explicit imports (no globals).
    cleanup();
  });

  it('renders Disconnected by default', () => {
    render(ConnectionStatus);
    expect(screen.getByText('Disconnected')).toBeTruthy();
  });

  it('renders Reconnecting... when sseStatus is reconnecting', () => {
    sseStatus.set('reconnecting');
    render(ConnectionStatus);
    expect(screen.getByText('Reconnecting...')).toBeTruthy();
  });

  it('renders nothing when connected (badge is hidden while healthy)', () => {
    sseStatus.set('connected');
    const { container } = render(ConnectionStatus);
    expect(screen.queryByText('Connected')).toBeNull();
    expect(container.textContent.trim()).toBe('');
  });
});
