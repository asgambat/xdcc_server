import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/svelte';
import CommandPalette from './CommandPalette.svelte';

const commands = [
  { view: 'dashboard', icon: '📊', label: 'Go to Dashboard', keywords: 'navigate dashboard' },
  { view: 'search', icon: '🔍', label: 'Go to Search', keywords: 'navigate search' },
  { action: 'pauseAll', icon: '⏸️', label: 'Pause all downloads', keywords: 'pause downloads queue' },
  { action: 'runWatchlist', icon: '👁️', label: 'Run watchlist: Ubuntu', keywords: 'watchlist ubuntu run' },
];

afterEach(() => {
  cleanup();
});

describe('CommandPalette', () => {
  it('renders nothing when hidden', () => {
    render(CommandPalette, { props: { visible: false, commands, onSelect: () => {} } });
    expect(screen.queryByLabelText('Command palette')).toBeNull();
    expect(screen.queryByText('Go to Dashboard')).toBeNull();
  });

  it('lists all commands when visible', () => {
    render(CommandPalette, { props: { visible: true, commands, onSelect: () => {} } });
    expect(screen.getByLabelText('Command palette')).toBeTruthy();
    expect(screen.getByText('Go to Dashboard')).toBeTruthy();
    expect(screen.getByText('Pause all downloads')).toBeTruthy();
    expect(screen.getByText('Run watchlist: Ubuntu')).toBeTruthy();
  });

  it('filters by label text', async () => {
    render(CommandPalette, { props: { visible: true, commands, onSelect: () => {} } });
    await fireEvent.input(screen.getByLabelText('Command palette'), { target: { value: 'pause' } });
    expect(screen.getByText('Pause all downloads')).toBeTruthy();
    expect(screen.queryByText('Go to Dashboard')).toBeNull();
  });

  it('filters by keywords too', async () => {
    render(CommandPalette, { props: { visible: true, commands, onSelect: () => {} } });
    await fireEvent.input(screen.getByLabelText('Command palette'), { target: { value: 'downloads' } });
    expect(screen.getByText('Pause all downloads')).toBeTruthy();
    expect(screen.queryByText('Go to Search')).toBeNull();
  });

  it('navigates the list with arrows and selects with Enter', async () => {
    const onSelect = vi.fn();
    render(CommandPalette, { props: { visible: true, commands, onSelect } });
    const input = screen.getByLabelText('Command palette');

    // ArrowDown: index 0 → 1, Enter selects 'Go to Search'.
    await fireEvent.keyDown(input, { key: 'ArrowDown' });
    await fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith(commands[1]);

    // ArrowUp: index 1 → 0, Enter selects 'Go to Dashboard'.
    await fireEvent.keyDown(input, { key: 'ArrowUp' });
    await fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenLastCalledWith(commands[0]);

    // ArrowUp wraps around: 0 → last.
    await fireEvent.keyDown(input, { key: 'ArrowUp' });
    await fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenLastCalledWith(commands[commands.length - 1]);
  });

  it('selects a command on click', async () => {
    const onSelect = vi.fn();
    render(CommandPalette, { props: { visible: true, commands, onSelect } });
    await fireEvent.click(screen.getByText('Pause all downloads'));
    expect(onSelect).toHaveBeenCalledWith(commands[2]);
  });

  it('emits close on Escape', async () => {
    const onSelect = vi.fn();
    render(CommandPalette, { props: { visible: true, commands, onSelect } });
    await fireEvent.keyDown(screen.getByLabelText('Command palette'), { key: 'Escape' });
    expect(onSelect).toHaveBeenCalledWith({ action: 'close' });
  });

  it('shows the empty state when nothing matches', async () => {
    render(CommandPalette, { props: { visible: true, commands, onSelect: () => {} } });
    await fireEvent.input(screen.getByLabelText('Command palette'), { target: { value: 'zzz' } });
    expect(screen.getByText('No matching commands')).toBeTruthy();
  });
});
