import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyProgress, useProgressStore } from '../../store/progressStore';
import type { QuizQuestion } from '../../types/content';
import { Quiz } from './Quiz';

const q: QuizQuestion = {
  prompt: 'Why did the manual rollback disappear?',
  correctId: 'b',
  options: [
    {
      id: 'a',
      text: 'The pod crashed',
      explanation: 'Pods crashing would not change the image tag.',
    },
    {
      id: 'b',
      text: 'ArgoCD selfHeal reverted the drift',
      explanation: 'Git is the desired state.',
    },
    { id: 'c', text: 'The CDN cached the old version', explanation: 'The CDN does not run pods.' },
  ],
  hints: {
    l1: 'Who else writes to the cluster?',
    l2: 'Controllers reconcile.',
    l3: { text: 'Check argocd app get.', why: 'Shows sync policy.' },
  },
};

beforeEach(() => useProgressStore.setState(emptyProgress()));

describe('Quiz', () => {
  it('shows every explanation after a wrong answer and allows retry', async () => {
    const user = userEvent.setup();
    const onAnswered = vi.fn();
    render(<Quiz id="m1.checkpoint" question={q} onAnswered={onAnswered} />);
    expect(screen.queryByText('Git is the desired state.')).toBeNull();

    await user.click(screen.getByRole('radio', { name: /pod crashed/ }));
    expect(onAnswered).toHaveBeenCalledWith(false, 'a');
    for (const o of q.options) expect(screen.getByText(o.explanation)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Not quite');

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await user.click(screen.getByRole('radio', { name: /selfHeal/ }));
    expect(onAnswered).toHaveBeenLastCalledWith(true, 'b');
    expect(screen.getByRole('status')).toHaveTextContent('Correct.');
  });

  it('ignores clicks after answering', async () => {
    const user = userEvent.setup();
    const onAnswered = vi.fn();
    render(<Quiz id="x" question={q} onAnswered={onAnswered} showHints={false} />);
    await user.click(screen.getByRole('radio', { name: /selfHeal/ }));
    await user.click(screen.getByRole('radio', { name: /CDN/ }));
    expect(onAnswered).toHaveBeenCalledTimes(1);
  });
});
