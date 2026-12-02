import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: vi.fn(() => ({ push: vi.fn() })),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: vi.fn(() => ({
    auth: {
      signInWithPassword: vi.fn(async () => ({ error: null })),
      signInWithOtp: vi.fn(async () => ({ error: null })),
      signInWithOAuth: vi.fn(async () => ({ error: null })),
      getSession: vi.fn(async () => ({ data: { session: null } })),
      resetPasswordForEmail: vi.fn(async () => ({ error: null })),
    },
  })),
}));

vi.mock('@/app/login/actions', () => ({
  loginAction: vi.fn(async () => ({ redirectUrl: '/dashboard' })),
}));

describe('login page', () => {
  it('renders the email and password fields', async () => {
    const { default: LoginPage } = await import('../page');
    render(<LoginPage />);
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  }, 30000);

  it('asks for an email address in the reset form and keeps the action disabled until one is typed', async () => {
    const { default: LoginPage } = await import('../page');
    render(<LoginPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));

    const email = screen.getByLabelText('Email');
    expect(email).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Send reset link' })).toBeDisabled();

    fireEvent.change(email, { target: { value: 'doctor@hospital.org' } });
    expect(screen.getByRole('button', { name: 'Send reset link' })).toBeEnabled();
  }, 30000);
});
