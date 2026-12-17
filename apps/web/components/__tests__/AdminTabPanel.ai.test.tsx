import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/components/TemplateEditor', () => ({ default: () => null }));
vi.mock('@/components/UserTable', () => ({ default: () => null }));
vi.mock('@/components/PaymentGatewayPanel', () => ({ default: () => null }));
vi.mock('@/components/CompetencyManager', () => ({ default: () => null }));
vi.mock('@/components/SubscriptionManager', () => ({ default: () => null }));
vi.mock('@/components/AIConfigPanel', () => ({
  default: ({ tenantSlug, config }: { tenantSlug: string; config: { model: string } | null }) => (
    <div data-testid="ai-panel">{tenantSlug}:{config?.model ?? 'none'}</div>
  ),
}));

import AdminTabPanel from '@/components/AdminTabPanel';

describe('AdminTabPanel AI section', () => {
  it('renders an AI tab that passes the tenant slug and saved config to AIConfigPanel', () => {
    render(
      <AdminTabPanel
        tenantSlug="demo"
        tenantId="11111111-1111-1111-1111-111111111111"
        tenantName="Demo Hospital"
        profileRole="institution_admin"
        templates={[]}
        users={[]}
        aiConfig={{
          id: 'cfg-1',
          tenant_id: '11111111-1111-1111-1111-111111111111',
          provider: 'openai',
          model: 'gpt-4o',
          endpoint_url: null,
          is_active: true,
          has_key: true,
        }}
        paymentConfig={null}
        totalCases={0}
        pendingCases={0}
      />
    );

    const aiTab = screen.getByRole('tab', { name: 'AI' });
    expect(aiTab).toBeTruthy();
    fireEvent.click(aiTab);
    expect(screen.getByTestId('ai-panel').textContent).toBe('demo:gpt-4o');
  });
});
