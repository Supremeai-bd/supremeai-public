import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ToastContainer } from './ToastContainer';
import { toast, useToastStore } from '../../stores/useToastStore';

// বাংলা মন্তব্য (#512): toast স্ক্রিন রিডারে ঘোষিত হয় এবং বন্ধ বাটনের নাম ও যথেষ্ট টাচ-টার্গেট আছে।
afterEach(() => {
  cleanup();
  useToastStore.setState({ toasts: [] });
});

describe('ToastContainer accessibility', () => {
  it('keeps a polite live region mounted even with no toasts', () => {
    render(<ToastContainer />);
    const region = screen.getByRole('region', { name: 'Notifications' });
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.children).toHaveLength(0);
  });

  it('announces errors as alerts and other toasts as status', () => {
    render(<ToastContainer />);
    act(() => {
      toast.error('Sign In Failed', 'Invalid email or password');
      toast.success('Welcome back', 'Signed in');
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Sign In Failed');
    expect(screen.getByRole('status')).toHaveTextContent('Welcome back');
  });

  it('has a named dismiss button with a padded target that removes the toast', () => {
    render(<ToastContainer />);
    act(() => {
      toast.info('Heads up');
    });
    const dismiss = screen.getByRole('button', { name: 'Dismiss notification' });
    expect(dismiss.className).toContain('p-1.5');
    fireEvent.click(dismiss);
    expect(screen.queryByText('Heads up')).toBeNull();
  });
});
