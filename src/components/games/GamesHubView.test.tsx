import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

vi.mock('../../stores/useAuthStore', () => ({
  useAuthStore: () => ({
    authUser: { id: 'u1', name: 'Test Player', email: 'player@example.com' },
  }),
}));

vi.mock('../../stores/useCustomerStore', () => ({
  useCustomerStore: () => ({
    teamMembers: [
      { id: 'm1', name: 'Alice Dev', role: 'Developer' },
      { id: 'm2', name: 'Bob QA', role: 'Reviewer' },
    ],
  }),
}));

import { GamesHubView } from './GamesHubView';

// Provide a minimal mock for HTMLCanvasElement getContext in jsdom
HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
  createLinearGradient: () => ({ addColorStop: vi.fn() }),
  createRadialGradient: () => ({ addColorStop: vi.fn() }),
  fillRect: vi.fn(),
  strokeRect: vi.fn(),
  beginPath: vi.fn(),
  closePath: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  arc: vi.fn(),
  fill: vi.fn(),
  stroke: vi.fn(),
  save: vi.fn(),
  restore: vi.fn(),
  setLineDash: vi.fn(),
  drawImage: vi.fn(),
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;

describe('GamesHubView', () => {
  it('renders lobby with Ludo, Carrom, and Chess cards and mode selectors', () => {
    render(<GamesHubView />);
    expect(screen.getByText('Play Ludo, Carrom & Chess')).toBeInTheDocument();
    expect(screen.getByText('Ludo Classic')).toBeInTheDocument();
    expect(screen.getByText('Carrom Striker')).toBeInTheDocument();
    expect(screen.getByText('Chess Arena')).toBeInTheDocument();
    expect(screen.getAllByText('Solo vs AI').length).toBeGreaterThan(0);
    expect(screen.getByText('Team Room')).toBeInTheDocument();
    expect(screen.getByText('Universal Match')).toBeInTheDocument();
  });

  it('launches Ludo, switches to Chess, and launches Carrom cleanly', () => {
    render(<GamesHubView />);
    fireEvent.click(screen.getByTestId('games-play-ludo'));
    expect(screen.getByTestId('ludo-roll-btn')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'chess' }));
    expect(screen.getByTestId('chess-board')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'carrom' }));
    expect(screen.getByTestId('carrom-canvas')).toBeInTheDocument();
    expect(screen.getByTestId('carrom-fire-btn')).toBeInTheDocument();
  });

  it('auto-moves the obvious token: roll 6 from the yard enters the board without a tap', () => {
    vi.useFakeTimers();
    const fillSpy = vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(((
      arr: Uint32Array
    ) => {
      arr[0] = 5; // (5 % 6) + 1 = 6
      return arr;
    }) as typeof crypto.getRandomValues);
    try {
      render(<GamesHubView />);
      fireEvent.click(screen.getByTestId('games-play-ludo'));

      const token = screen.getByTestId('ludo-token-red-0');
      const yardTransform = token.getAttribute('transform');

      fireEvent.click(screen.getByTestId('ludo-roll-btn'));
      // Dice animation first (6 ticks × 48ms), flush so the move phase renders…
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(document.body.textContent).toContain('Auto-moving');
      // …then the obvious auto-move delay (450ms) — still no token tap
      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(screen.getByTestId('ludo-token-red-0').getAttribute('transform')).not.toBe(
        yardTransform
      );
    } finally {
      fillSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('launches Teen Patti and Poker card games from the lobby', () => {
    render(<GamesHubView />);
    expect(screen.getByText('Teen Patti')).toBeInTheDocument();
    expect(screen.getByText('Texas Poker')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('games-play-teen-patti'));
    expect(screen.getByTestId('teen-patti-board')).toBeInTheDocument();
    expect(screen.getByTestId('tp-blind-btn')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Poker' }));
    expect(screen.getByTestId('poker-board')).toBeInTheDocument();
  });
});
