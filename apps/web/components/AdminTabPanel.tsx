'use client';

import { useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import TemplateEditor from '@/components/TemplateEditor';
import UserTable from '@/components/UserTable';
import PaymentGatewayPanel from '@/components/PaymentGatewayPanel';
import CompetencyManager from '@/components/CompetencyManager';
import SubscriptionManager from '@/components/SubscriptionManager';
import AIConfigPanel from '@/components/AIConfigPanel';
import InstitutionSettingsPanel from '@/components/InstitutionSettingsPanel';
import TenantModulesPanel from '@/components/TenantModulesPanel';
import { defaultTenantModules, type TenantModuleMap } from '@/lib/tenant/modules';

interface GatewayConfig {
  id: string;
  tenant_id: string;
  provider: string;
  publishable_key: string;
  has_secret_key: boolean;
  has_webhook_secret: boolean;
  endpoint_url: string | null;
  is_active: boolean;
}

interface AiConfigData {
  id: string;
  tenant_id: string;
  provider: string;
  model: string;
  endpoint_url: string | null;
  is_active: boolean;
  has_key: boolean;
}

interface AdminTabPanelProps {
  tenantSlug: string;
  tenantId: string;
  tenantName: string;
  profileRole: string;
  templates: unknown[];
  users: unknown[];
  aiConfig: AiConfigData | null;
  paymentConfig: GatewayConfig | null;
  totalCases: number;
  pendingCases: number;
  initialModules?: TenantModuleMap;
}

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'institution', label: 'Institution' },
  { id: 'modules', label: 'Modules' },
  { id: 'templates', label: 'Case Templates' },
  { id: 'users', label: 'Users & Roles' },
  { id: 'subscriptions', label: 'Subscriptions' },
  { id: 'payment', label: 'Payment Gateway' },
  { id: 'accreditation', label: 'Accreditation' },
  { id: 'ai', label: 'AI' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export default function AdminTabPanel({
  tenantSlug,
  tenantId,
  tenantName,
  profileRole,
  templates,
  users,
  aiConfig,
  paymentConfig,
  totalCases,
  pendingCases,
  initialModules,
}: AdminTabPanelProps) {
  const [activeTab, setActiveTab] = useState<TabId>('overview');

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = TABS.findIndex((tab) => tab.id === activeTab);
    let next = current;
    if (event.key === 'ArrowRight') next = (current + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') next = (current - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = TABS.length - 1;
    else return;
    event.preventDefault();
    const id = TABS[next].id;
    setActiveTab(id);
    document.getElementById(`admin-tab-${id}`)?.focus();
  };

  return (
    <div>
      <div className="flex gap-1 border-b border-border mb-6 overflow-x-auto" role="tablist" aria-label="Admin sections" onKeyDown={onTabKeyDown}>
        {TABS.map((tab) => (
          <button
            key={tab.id}
            id={`admin-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls={`admin-panel-${tab.id}`}
            tabIndex={activeTab === tab.id ? 0 : -1}
            onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-2.5 text-sm font-medium transition-colors rounded-t-lg whitespace-nowrap ${
              activeTab === tab.id
                ? 'text-fg-primary border-b-2 border-primary'
                : 'text-text-muted hover:text-text-secondary'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={`admin-panel-${activeTab}`}
        aria-labelledby={`admin-tab-${activeTab}`}
        tabIndex={0}
      >

      {activeTab === 'overview' && (
        <div className="panel p-5">
          <h2 className="text-lg font-heading font-semibold mb-2">Program Analytics</h2>
          <p className="text-sm text-text-muted mb-4">
            View institution-wide completion rates, pending verifications, and specialty distribution.
          </p>
          <div className="flex gap-6 mb-4">
            <div>
              <p className="text-xs text-text-muted">Total Cases</p>
              <p className="text-2xl font-bold font-heading">{totalCases}</p>
            </div>
            <div>
              <p className="text-xs text-text-muted">Pending Verification</p>
              <p className="text-2xl font-bold font-heading text-fg-warning">{pendingCases}</p>
            </div>
            <div>
              <p className="text-xs text-text-muted">Residents</p>
              <p className="text-2xl font-bold font-heading">{((users ?? []) as unknown[]).length}</p>
            </div>
          </div>
          <Link
            href={`/${tenantSlug}/admin/overview`}
            className="inline-flex items-center rounded-full bg-primary text-text-on-primary px-4 py-2.5 text-sm font-medium hover:opacity-90 transition-opacity"
          >
            Open Program Overview
          </Link>

          <div className="mt-8">
            <h2 className="text-lg font-heading font-semibold mb-1">Settings &amp; Integrations</h2>
            <p className="text-sm text-text-muted mb-4">
              Enterprise controls that live on their own pages.
            </p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                { href: 'sso', label: 'Single Sign-On', hint: 'SAML / OIDC identity provider' },
                { href: 'scim', label: 'SCIM Provisioning', hint: 'Sync users from your IdP' },
                { href: 'webhooks', label: 'Webhooks', hint: 'Event delivery to your systems' },
                { href: 'white-label', label: 'White Label', hint: 'Logo, colours, portal name' },
                { href: 'mobile', label: 'Mobile App', hint: 'Modules, maintenance, versions, push' },
                { href: 'retention', label: 'Data Retention', hint: 'Retention window and purge' },
                { href: 'pages', label: 'Public Pages', hint: 'Author and publish tenant pages' },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={`/${tenantSlug}/admin/${item.href}`}
                  className="block rounded-xl border border-border p-4 hover:bg-backdrop transition-colors"
                >
                  <span className="block text-sm font-medium text-text-primary">{item.label}</span>
                  <span className="block text-xs text-text-muted mt-1">{item.hint}</span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'institution' && (
        <div className="panel p-5">
          <InstitutionSettingsPanel tenantSlug={tenantSlug} initialName={tenantName} />
        </div>
      )}

      {activeTab === 'modules' && (
        <div className="panel p-5">
          <TenantModulesPanel
            tenantSlug={tenantSlug}
            initialModules={initialModules ?? defaultTenantModules()}
          />
        </div>
      )}

      {activeTab === 'templates' && (
        <div>
          <div className="mb-4">
            <Link
              href={`/${tenantSlug}/admin/templates`}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-white text-sm hover:opacity-90 transition-opacity"
            >
              Open Template Builder
              <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path fillRule="evenodd" d="M3 10a.75.75 0 01.75-.75h10.638L10.23 5.29a.75.75 0 111.04-1.08l5.5 5.25a.75.75 0 010 1.08l-5.5 5.25a.75.75 0 11-1.04-1.08l4.158-3.96H3.75A.75.75 0 013 10z" clipRule="evenodd" />
              </svg>
            </Link>
          </div>
          <TemplateEditor tenantId={tenantId} templates={templates as never[]} />
        </div>
      )}

      {activeTab === 'users' && (
        <div className="ap-screen">
          <div className="ap-head">
            <div>
              <h2>Users and roles</h2>
              <p>
                Everyone who can sign in to this institution. The role sets what they can open;
                the status sets whether they can sign in at all.
              </p>
            </div>
            {['institution_admin', 'admin'].includes(profileRole) && (
              <Link href={`/${tenantSlug}/invites`} className="ap-btn ap-btn--primary">
                Invite people
              </Link>
            )}
          </div>

          <UserTable tenantSlug={tenantSlug} />
        </div>
      )}

      {activeTab === 'subscriptions' && (
        <SubscriptionManager tenantSlug={tenantSlug} />
      )}

      {activeTab === 'payment' && (
        <PaymentGatewayPanel tenantSlug={tenantSlug} config={paymentConfig} />
      )}

      {activeTab === 'accreditation' && (
        <CompetencyManager tenantId={tenantId} />
      )}
      {activeTab === 'ai' && (
        <AIConfigPanel tenantSlug={tenantSlug} config={aiConfig} />
      )}
      </div>
    </div>
  );
}
