import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { terminalBus } from '../../lib/terminalBus';
import { emptyProgress, useProgressStore } from '../../store/progressStore';
import { defaultSettings, useSettingsStore } from '../../store/settingsStore';
import type { HintSet } from '../../types/content';
import { ConnectedHintLadder, HARDCORE_L3_NOTE } from './HintLadder';

const hints: HintSet = {
  l1: 'Look at the CDN response headers.',
  l2: 'A cache stores one object per cache key. More key variants means fewer hits.',
  l3: {
    text: 'Inspect the cache status of an image.',
    command: 'curl -I https://pulsegrid.sim/imgproxy/w_640/hero.jpg',
    why: 'The x-cache and vary headers show whether the edge served it and what it keys on.',
  },
};

const btn = (level: number) =>
  screen.getByRole('button', { name: new RegExp(`Show Level ${level}`) });

beforeEach(() => {
  useProgressStore.setState(emptyProgress());
  useSettingsStore.setState({ ...defaultSettings });
});

describe('HintLadder (R5)', () => {
  it('unlocks tiers strictly in order and records usage', async () => {
    const user = userEvent.setup();
    render(<ConnectedHintLadder itemId="m3.cache" hints={hints} />);
    expect(btn(1)).toBeEnabled();
    expect(btn(2)).toBeDisabled();
    expect(btn(3)).toBeDisabled();

    await user.click(btn(1));
    expect(screen.getByText(hints.l1)).toBeInTheDocument();
    expect(btn(2)).toBeEnabled();
    expect(btn(3)).toBeDisabled();
    expect(useProgressStore.getState().hintUsage['m3.cache']).toBe(1);

    await user.click(btn(2));
    await user.click(btn(3));
    expect(screen.getByText(hints.l3.command ?? '')).toBeInTheDocument();
    expect(screen.getByText(hints.l3.why)).toBeInTheDocument();
    expect(useProgressStore.getState().hintUsage['m3.cache']).toBe(3);
  });

  it('disables Level 3 in Hardcore Mode (R5.6)', async () => {
    const user = userEvent.setup();
    useSettingsStore.setState({ difficulty: 'hardcore' });
    render(<ConnectedHintLadder itemId="h" hints={hints} />);
    await user.click(btn(1));
    await user.click(btn(2));
    expect(screen.getByText(hints.l2)).toBeInTheDocument();
    expect(btn(3)).toBeDisabled();
    expect(screen.getByText(HARDCORE_L3_NOTE)).toBeInTheDocument();
    expect(useProgressStore.getState().hintUsage['h']).toBe(2);
  });

  it('offers Paste to terminal only while a terminal is open (R5.4)', async () => {
    const user = userEvent.setup();
    useProgressStore.setState({ hintUsage: { p: 3 } });
    render(<ConnectedHintLadder itemId="p" hints={hints} />);
    expect(screen.queryByRole('button', { name: /Paste to terminal/ })).toBeNull();

    const pasted: string[] = [];
    let unregister = () => {};
    act(() => {
      unregister = terminalBus.register((c) => pasted.push(c));
    });
    await user.click(screen.getByRole('button', { name: /Paste to terminal/ }));
    expect(pasted).toEqual([hints.l3.command]);

    act(() => unregister());
    expect(screen.queryByRole('button', { name: /Paste to terminal/ })).toBeNull();
  });
});
