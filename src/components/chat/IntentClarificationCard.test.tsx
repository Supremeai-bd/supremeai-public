import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IntentClarificationCard } from './IntentClarificationCard';
import type { PendingClarification } from '../../services/intentOrchestrator';

const clarification: PendingClarification = {
  id: 'clarify-1',
  originalPrompt: 'Build a website',
  question: 'What kind of website?',
  options: ['Portfolio', 'Shop'],
  language: 'en',
};

describe('IntentClarificationCard', () => {
  afterEach(cleanup);

  it('accepts a custom answer without requiring a predefined option', () => {
    const onSelectOption = vi.fn();
    render(
      <IntentClarificationCard
        clarification={clarification}
        onSelectOption={onSelectOption}
        onSkip={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    const button = screen.getByRole('button', { name: 'Continue' });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Write your own answer'), {
      target: { value: '  A community library  ' },
    });
    fireEvent.click(button);
    expect(onSelectOption).toHaveBeenCalledWith('A community library');
  });

  it('retains the suggested options and skip path', () => {
    const onSelectOption = vi.fn();
    const onSkip = vi.fn();
    render(
      <IntentClarificationCard
        clarification={clarification}
        onSelectOption={onSelectOption}
        onSkip={onSkip}
        onCancel={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Portfolio' }));
    expect(onSelectOption).toHaveBeenCalledWith('Portfolio');
    fireEvent.click(screen.getByRole('button', { name: 'Skip and proceed directly' }));
    expect(onSkip).toHaveBeenCalledOnce();
  });

  it('provides Bengali labels for a Bengali clarification', () => {
    render(
      <IntentClarificationCard
        clarification={{ ...clarification, language: 'bn' }}
        onSelectOption={vi.fn()}
        onSkip={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    expect(screen.getByLabelText('নিজের উত্তর লিখুন')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'চালিয়ে যান' })).toBeDisabled();
  });
});
