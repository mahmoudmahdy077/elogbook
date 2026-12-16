import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
}));

import AIConfigPanel from '@/components/AIConfigPanel';

describe('AIConfigPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saves a new configuration through the tenant slug route', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    render(<AIConfigPanel tenantSlug="demo" config={null} />);

    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'gpt-4o' } });
    fireEvent.change(document.getElementById('api-key') as HTMLInputElement, { target: { value: 'sk-test' } });
    fireEvent.click(screen.getByText('Save Configuration'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/demo/admin/ai-config',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(payload).toMatchObject({ provider: 'openai', model: 'gpt-4o', api_key: 'sk-test' });
    expect(await screen.findByText('AI configuration saved successfully.')).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it('uses PUT when an existing configuration id is present', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    render(
      <AIConfigPanel
        tenantSlug="demo"
        config={{
          id: 'cfg-1',
          tenant_id: 't1',
          provider: 'anthropic',
          model: 'claude-3-5-sonnet-latest',
          has_key: true,
          endpoint_url: null,
          is_active: true,
        }}
      />,
    );

    fireEvent.click(screen.getByText('Save Configuration'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/demo/admin/ai-config',
        expect.objectContaining({ method: 'PUT' }),
      );
    });
  });

  it('shows the server plan-gate error message', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Not available on your plan' }),
    });
    render(<AIConfigPanel tenantSlug="demo" config={null} />);

    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'gpt-4o' } });
    fireEvent.change(document.getElementById('api-key') as HTMLInputElement, { target: { value: 'sk-test' } });
    fireEvent.click(screen.getByText('Save Configuration'));

    expect(await screen.findByText('Not available on your plan')).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});
