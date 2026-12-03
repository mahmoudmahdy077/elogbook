'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/Toast';

interface InviteMentorProps {
  tenantSlug: string;
}

export default function InviteMentor({ tenantSlug }: InviteMentorProps) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('resident');
  const [loading, setLoading] = useState(false);
  const [inviteLink, setInviteLink] = useState('');
  const [bulkEmails, setBulkEmails] = useState('');
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [errors, setErrors] = useState<string[]>([]);
  const [successCount, setSuccessCount] = useState(0);
  const { show: showToast } = useToast();
  const router = useRouter();

  const handleSingleInvite = async () => {
    setErrors([]);
    if (!email) {
      setErrors(['Email is required']);
      return;
    }

    setLoading(true);
    try {
      // The API sends the invitation email and writes the tenant_invites row
      // that handle_new_user reads. A direct insert never mailed anyone and
      // the generated ?invite= link was ignored by signup.
      const res = await fetch(`/api/${tenantSlug}/admin/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, role, full_name: email.split('@')[0] }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setErrors([payload.error ?? 'Could not send the invitation.']);
        return;
      }
      setInviteLink('');
      showToast(payload.message ?? 'Invitation sent', 'success');
      router.refresh();
    } catch (err) {
      setErrors([err instanceof Error ? err.message : 'Failed to create invite']);
    } finally {
      setLoading(false);
    }
  };

  const handleBulkImport = async () => {
    setErrors([]);
    setSuccessCount(0);

    const emails = bulkEmails
      .split(/[\n,;]+/)
      .map(e => e.trim())
      .filter(e => e && e.includes('@'));

    if (emails.length === 0) {
      setErrors(['No valid emails found']);
      return;
    }

    setLoading(true);
    let success = 0;
    let failed = 0;

    for (const emailAddr of emails) {
      try {
        const res = await fetch(`/api/${tenantSlug}/admin/invite`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: emailAddr, role, full_name: emailAddr.split('@')[0] }),
        });
        if (res.ok) success++;
        else failed++;
      } catch {
        failed++;
      }
    }

    setSuccessCount(success);
    setLoading(false);

    if (success > 0) {
      showToast(`Successfully invited ${success} users`, 'success');
      router.refresh();
    }
    if (failed > 0) {
      setErrors([`${failed} emails failed to send`]);
    }
  };

  const copyLink = () => {
    navigator.clipboard.writeText(inviteLink);
    showToast('Invite link copied to clipboard', 'success');
  };

  const generateRegLink = () => {
    const link = `${window.location.origin}/signup?tenant=${tenantSlug}`;
    setInviteLink(link);
  };

  const bulkCount = bulkEmails.split(/[\n,;]+/).filter(e => e.trim() && e.includes('@')).length;

  return (
    <section className="ap-panel" aria-labelledby="ap-invite-title">
      <div className="ap-panel-head ap-panel-head--split">
        <div>
          <h2 id="ap-invite-title">Invite people</h2>
          <p>Send one invitation or paste a list. Each invitation creates a pending account in this institution.</p>
        </div>
        <div className="ap-panel-tools">
          <div className="ap-segmented" role="group" aria-label="Invite mode">
            <button
              type="button"
              aria-pressed={mode === 'single'}
              onClick={() => setMode('single')}
              className="ap-segmented__btn"
            >
              Single invite
            </button>
            <button
              type="button"
              aria-pressed={mode === 'bulk'}
              onClick={() => setMode('bulk')}
              className="ap-segmented__btn"
            >
              Bulk import
            </button>
          </div>
          <button
            type="button"
            onClick={generateRegLink}
            className="ap-btn ap-btn--quiet"
          >
            Signup link
          </button>
        </div>
      </div>

      {inviteLink && (
        <div className="ap-notice ap-notice--success">
          <p className="ap-notice__title">Signup link</p>
          <div className="ap-copy-row">
            <input
              aria-label="Invite link"
              type="text"
              value={inviteLink}
              readOnly
              className="ap-input ap-input--mono"
            />
            <button type="button" onClick={copyLink} className="ap-btn ap-btn--secondary">
              Copy
            </button>
          </div>
          <button
            type="button"
            onClick={() => { setInviteLink(''); setEmail(''); setBulkEmails(''); }}
            className="ap-link-btn"
          >
            Done
          </button>
        </div>
      )}

      {errors.length > 0 && (
        <div className="ap-notice ap-notice--error" role="alert">
          {errors.map((e, i) => <p key={i}>{e}</p>)}
        </div>
      )}

      {successCount > 0 && (
        <div className="ap-notice ap-notice--success" role="status">
          Successfully invited {successCount} users
        </div>
      )}

      {mode === 'single' ? (
        <div className="ap-form-grid ap-form-grid--invite">
          <div className="ap-field">
            <label htmlFor="email" className="ap-label">Email</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="user@hospital.org"
              aria-invalid={errors.length > 0 && !email ? true : undefined}
              className="ap-input"
            />
          </div>

          <div className="ap-field">
            <label htmlFor="role" className="ap-label">Role</label>
            <select
              id="role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="ap-select"
            >
              <option value="resident">Resident</option>
              <option value="supervisor">Supervisor</option>
              <option value="director">Director</option>
              <option value="institution_admin">Institution Admin</option>
            </select>
          </div>

          <div className="ap-form-actions">
            <button
              type="button"
              onClick={handleSingleInvite}
              disabled={loading}
              className="ap-btn ap-btn--primary"
            >
              {loading ? 'Sending invitation…' : 'Send invitation'}
            </button>
          </div>
        </div>
      ) : (
        <div className="ap-form-grid ap-form-grid--invite">
          <div className="ap-field ap-field--wide">
            <label htmlFor="email-list" className="ap-label">
              Email list
            </label>
            <textarea
              id="email-list"
              value={bulkEmails}
              onChange={(e) => setBulkEmails(e.target.value)}
              placeholder={`resident1@hospital.org\nresident2@hospital.org\nresident3@hospital.org`}
              className="ap-input ap-textarea"
            />
            <p className="ap-hint">One address per line, or separated by commas.</p>
          </div>

          <div className="ap-field">
            <label htmlFor="role-all-users" className="ap-label">Role for every address</label>
            <select
              id="role-all-users"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="ap-select"
            >
              <option value="resident">Resident</option>
              <option value="supervisor">Supervisor</option>
              <option value="director">Director</option>
              <option value="institution_admin">Institution Admin</option>
            </select>
          </div>

          <div className="ap-form-actions">
            <button
              type="button"
              onClick={handleBulkImport}
              disabled={loading}
              className="ap-btn ap-btn--primary"
            >
              {loading ? 'Importing…' : `Import ${bulkCount} users`}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
