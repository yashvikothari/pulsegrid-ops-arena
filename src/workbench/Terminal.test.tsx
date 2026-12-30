import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { terminalBus } from '../lib/terminalBus';
import { emptyProgress, useProgressStore } from '../store/progressStore';
import { defaultSettings, useSettingsStore } from '../store/settingsStore';
import { resetSimForTests, useSimStore } from '../store/simStore';
import { useWorkbenchStore } from '../store/workbenchStore';
import { Terminal } from './Terminal';

beforeEach(() => {
  resetSimForTests();
  useProgressStore.setState(emptyProgress());
  useSettingsStore.setState({ ...defaultSettings });
});

const input = () => screen.getByRole('textbox', { name: 'Terminal command' });
const log = () => screen.getByRole('log', { name: 'Terminal output' });

describe('Terminal (task 11.1, R12)', () => {
  it('runs a command, prints output, and records history', async () => {
    const user = userEvent.setup();
    render(<Terminal />);
    await user.type(input(), 'kubectl get pods -l app=auth-core{Enter}');
    expect(log()).toHaveTextContent('oncall@pulsegrid (prod) $ kubectl get pods -l app=auth-core');
    expect(log()).toHaveTextContent(/auth-core-\w+-\w+ 1\/1 Running/);
    expect(input()).toHaveValue('');
    expect(useProgressStore.getState().terminalHistory).toEqual([
      'kubectl get pods -l app=auth-core',
    ]);
  });

  it('browses history with Up and Down', async () => {
    const user = userEvent.setup();
    useProgressStore.setState({
      terminalHistory: ['git log --oneline', 'dig +short pulsegrid.sim'],
    });
    render(<Terminal />);
    await user.type(input(), 'draft');
    await user.keyboard('{ArrowUp}');
    expect(input()).toHaveValue('dig +short pulsegrid.sim');
    await user.keyboard('{ArrowUp}');
    expect(input()).toHaveValue('git log --oneline');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(input()).toHaveValue('draft');
  });

  it('completes with Tab and lists several matches', async () => {
    const user = userEvent.setup();
    render(<Terminal />);
    await user.type(input(), 'kub');
    await user.keyboard('{Tab}');
    expect(input()).toHaveValue('kubectl ');
    expect(input()).toHaveFocus();
    await user.clear(input());
    await user.type(input(), 'kubectl --context=stage logs media-worker-');
    await user.keyboard('{Tab}');
    expect(log()).toHaveTextContent(/media-worker-\w+-\w+\s+media-worker-\w+-\w+/);
  });

  it('applies World changes through the store and updates the prompt', async () => {
    const user = userEvent.setup();
    render(<Terminal />);
    await user.type(input(), 'kubectl config use-context dev{Enter}');
    expect(useSimStore.getState().world.session.kubeContext).toBe('dev');
    expect(screen.getByText('oncall@pulsegrid (dev) $')).toBeInTheDocument();
  });

  it('Ctrl+L clears and Ctrl+C cancels the input', async () => {
    const user = userEvent.setup();
    render(<Terminal />);
    await user.type(input(), 'help{Enter}');
    expect(log()).toHaveTextContent('kubectl');
    await user.keyboard('{Control>}l{/Control}');
    expect(log()).not.toHaveTextContent('kubectl');
    await user.type(input(), 'half typed');
    await user.keyboard('{Control>}c{/Control}');
    expect(input()).toHaveValue('');
    expect(log()).toHaveTextContent('half typed^C');
  });

  it('shows the cheat-sheet in Practice Mode and pastes a clicked example (R12.6)', async () => {
    const user = userEvent.setup();
    render(<Terminal />);
    expect(screen.getByText('Command cheat-sheet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'git log --oneline' }));
    expect(input()).toHaveValue('git log --oneline');
  });

  it('hides the cheat-sheet in Hardcore Mode (R12.7)', () => {
    useSettingsStore.setState({ difficulty: 'hardcore' });
    render(<Terminal />);
    expect(screen.queryByText('Command cheat-sheet')).toBeNull();
    expect(screen.queryByRole('button', { name: 'git log --oneline' })).toBeNull();
  });

  it('accepts pastes from hints and focus requests from the map', () => {
    useWorkbenchStore.getState().setFocus({ terminalInput: 'kubectl --context=stage get pods' });
    render(<Terminal />);
    expect(input()).toHaveValue('kubectl --context=stage get pods');
    act(() => {
      terminalBus.paste('dig +short pulsegrid.sim');
    });
    expect(input()).toHaveValue('dig +short pulsegrid.sim');
  });

  it('keeps scrollback when the terminal remounts (tab switches)', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Terminal />);
    await user.type(input(), 'dig +short pulsegrid.sim{Enter}');
    unmount();
    render(<Terminal />);
    expect(log()).toHaveTextContent('203.0.113.10');
  });

  it('wraps long lines on phones instead of clipping them', async () => {
    const user = userEvent.setup();
    render(<Terminal />);
    await user.type(input(), 'kubectl get pods{Enter}');
    for (const line of log().querySelectorAll('[data-line]')) {
      expect(line.className).toContain('whitespace-pre-wrap');
      expect(line.className).toContain('break-words');
    }
    expect(log().className).toContain('overflow-x-auto');
    expect(input().className).toContain('min-w-0');
  });

  it('has a Run button next to the input that runs the prefilled command', async () => {
    const user = userEvent.setup();
    useWorkbenchStore.getState().setFocus({ terminalInput: 'kubectl --context=stage get pods' });
    render(<Terminal />);
    await user.click(screen.getByRole('button', { name: 'Run command' }));
    expect(log()).toHaveTextContent('oncall@pulsegrid (prod) $ kubectl --context=stage get pods');
    expect(input()).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Run command' })).toBeDisabled();
  });

  it('cheat-sheet examples use real pod names and the active context', async () => {
    const user = userEvent.setup();
    useSimStore.getState().dispatch({ type: 'session/useContext', env: 'stage' });
    render(<Terminal />);
    expect(screen.queryByText(/<pod>|<sha>|<ctx>/)).toBeNull();
    const chip = screen.getByRole('button', { name: /^kubectl --context=stage describe pod / });
    await user.click(chip);
    await user.click(screen.getByRole('button', { name: 'Run command' }));
    expect(log()).toHaveTextContent('Name:');
    expect(log()).not.toHaveTextContent('NotFound');
  });

  it('clears scrollback when switching between live screens', async () => {
    const user = userEvent.setup();
    useWorkbenchStore.getState().enterScope('sandbox');
    render(<Terminal />);
    await user.type(input(), 'dig +short pulsegrid.sim{Enter}');
    expect(log()).toHaveTextContent('203.0.113.10');
    act(() => useWorkbenchStore.getState().enterScope('sandbox'));
    expect(log()).toHaveTextContent('203.0.113.10');
    act(() => useWorkbenchStore.getState().enterScope('mission:m1-selfheal-trap'));
    expect(log()).not.toHaveTextContent('203.0.113.10');
  });
});
