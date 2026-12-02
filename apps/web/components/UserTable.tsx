'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

interface User {
  id: string;
  user_id: string;
  full_name: string;
  role: string;
  specialty: string | null;
  status: string;
  created_at: string;
  last_login_at: string | null;
  deactivated_at: string | null;
}

interface UserTableProps {
  tenantSlug: string;
}

const ROLE_OPTIONS = [
  { value: '', label: 'All Roles' },
  { value: 'resident', label: 'Resident' },
  { value: 'supervisor', label: 'Supervisor' },
  { value: 'director', label: 'Director' },
  { value: 'institution_admin', label: 'Institution Admin' },
  { value: 'admin', label: 'Admin' },
];

const STATUS_OPTIONS = [
  { value: '', label: 'All Statuses' },
  { value: 'active', label: 'Active' },
  { value: 'pending', label: 'Pending' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'deactivated', label: 'Deactivated' },
];

const ROLE_LABEL: Record<string, string> = {
  resident: 'Resident',
  supervisor: 'Supervisor',
  director: 'Director',
  institution_admin: 'Institution admin',
  admin: 'Admin',
};

export default function UserTable({ tenantSlug }: UserTableProps) {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [selectedUsers, setSelectedUsers] = useState<string[]>([]);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (search) params.set('search', search);
      if (roleFilter) params.set('role', roleFilter);
      if (statusFilter) params.set('status', statusFilter);

      const res = await fetch(`/api/${tenantSlug}/admin/users?${params}`);
      if (!res.ok) {
        setLoadError(
          res.status === 403
            ? 'Your role can open this page but not the directory. Ask an institution admin to change the role or the listing.'
            : 'The directory could not be loaded. Try again in a moment.',
        );
        return;
      }
      const contentType = res.headers.get('content-type');
      if (!contentType?.includes('application/json')) {
        setLoadError('The directory returned an unexpected response.');
        return;
      }
      const data = await res.json();
      setUsers(data.users ?? []);
      setTotalPages(data.pages ?? 1);
      setTotal(data.total ?? data.users?.length ?? 0);
    } catch {
      setLoadError('The directory could not be reached. Check the connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [tenantSlug, page, search, roleFilter, statusFilter]);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  const handleAction = useCallback(async (userId: string, action: string, body?: Record<string, unknown>) => {
    setActionLoading(userId);
    try {
      const res = await fetch(`/api/${tenantSlug}/admin/users/${userId}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...body }),
      });
      if (!res.ok) {
        const data = await res.json();
        alert(data.error || 'Failed');
        return;
      }
      loadUsers();
    } finally {
      setActionLoading(null);
    }
  }, [tenantSlug, loadUsers]);

  const handleBulkAction = useCallback(async (action: string) => {
    if (selectedUsers.length === 0) return;
    for (const userId of selectedUsers) {
      await handleAction(userId, action);
    }
    setSelectedUsers([]);
  }, [selectedUsers, handleAction]);

  const handleDelete = useCallback(async (userId: string) => {
    if (!confirm('Delete this user? This cannot be undone.')) return;
    setActionLoading(userId);
    try {
      const res = await fetch(`/api/${tenantSlug}/admin/users/${userId}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json();
        alert(data.error || 'Failed');
        return;
      }
      loadUsers();
    } finally {
      setActionLoading(null);
    }
  }, [tenantSlug, loadUsers]);

  const closeEditor = useCallback(() => setEditingUser(null), []);
  const filtered = Boolean(search || roleFilter || statusFilter);

  return (
    <section className="ap-panel" aria-labelledby="ap-directory-title">
      <div className="ap-panel-head">
        <div>
          <h3 id="ap-directory-title">Directory</h3>
          <p>
            {loadError
              ? 'Directory unavailable'
              : loading
                ? 'Loading accounts…'
                : `${total} ${total === 1 ? 'account' : 'accounts'}${filtered ? ' match these filters' : ' in this institution'}`}
          </p>
        </div>
      </div>

      <div className="ap-toolbar">
        <div className="ap-field ap-field--search">
          <label className="ap-label" htmlFor="ap-user-search">Search</label>
          <input
            id="ap-user-search"
            type="search"
            placeholder="Name or specialty"
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1); }}
            className="ap-input"
          />
        </div>
        <div className="ap-field">
          <label className="ap-label" htmlFor="ap-role-filter">Role</label>
          <select
            id="ap-role-filter"
            value={roleFilter}
            onChange={e => { setRoleFilter(e.target.value); setPage(1); }}
            className="ap-select"
          >
            {ROLE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div className="ap-field">
          <label className="ap-label" htmlFor="ap-status-filter">Status</label>
          <select
            id="ap-status-filter"
            value={statusFilter}
            onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
            className="ap-select"
          >
            {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      </div>

      {selectedUsers.length > 0 && (
        <div className="ap-bulk">
          <span className="ap-bulk__count">{selectedUsers.length} selected</span>
          <div className="ap-bulk__actions">
            <button type="button" onClick={() => handleBulkAction('deactivate')} className="ap-btn ap-btn--quiet">Deactivate</button>
            <button type="button" onClick={() => handleBulkAction('reactivate')} className="ap-btn ap-btn--quiet">Reactivate</button>
            <button type="button" onClick={() => setSelectedUsers([])} className="ap-btn ap-btn--quiet">Clear</button>
          </div>
        </div>
      )}

      {loadError ? (
        <div className="ap-notice ap-notice--error" role="alert">
          <p>{loadError}</p>
          <div className="ap-notice__actions">
            <button type="button" onClick={loadUsers} className="ap-btn ap-btn--secondary">
              Try again
            </button>
          </div>
        </div>
      ) : loading ? (
        <div className="ap-skeleton" aria-busy="true" aria-label="Loading accounts">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="ap-skeleton__row" />
          ))}
        </div>
      ) : users.length === 0 ? (
        <div className="ap-empty">
          <p className="ap-empty__title">No accounts found</p>
          <p className="ap-empty__body">
            {filtered
              ? 'No account matches this search and filter combination. Widen the filters to see the directory.'
              : 'This institution has no accounts yet. Invite the first person from the Invites page.'}
          </p>
        </div>
      ) : (
        <div className="ap-table-wrap">
          <table className="ap-table ap-table--directory">
            <thead>
              <tr>
                <th scope="col" className="ap-col-check">
                  <input
                    type="checkbox"
                    aria-label="Select every account on this page"
                    checked={selectedUsers.length === users.length && users.length > 0}
                    onChange={e => setSelectedUsers(e.target.checked ? users.map(u => u.id) : [])}
                    className="ap-check"
                  />
                </th>
                <th scope="col">Name</th>
                <th scope="col">Role</th>
                <th scope="col">Specialty</th>
                <th scope="col">Status</th>
                <th scope="col">Joined</th>
                <th scope="col" className="ap-col-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map(u => (
                <tr key={u.id}>
                  <td className="ap-col-check" data-label="Select">
                    <input
                      type="checkbox"
                      aria-label={`Select ${u.full_name}`}
                      checked={selectedUsers.includes(u.id)}
                      onChange={e => setSelectedUsers(prev => e.target.checked ? [...prev, u.id] : prev.filter(id => id !== u.id))}
                      className="ap-check"
                    />
                  </td>
                  <td data-label="Name">
                    <span className="ap-name">{u.full_name}</span>
                  </td>
                  <td data-label="Role">
                    <span className="ap-chip ap-chip--role">{ROLE_LABEL[u.role] ?? u.role}</span>
                  </td>
                  <td data-label="Specialty" className="ap-cell-muted ap-cell-specialty">{u.specialty || '—'}</td>
                  <td data-label="Status">
                    <span className={`ap-chip ap-chip--${u.status || 'active'}`}>{u.status || 'active'}</span>
                  </td>
                  <td data-label="Joined" className="ap-cell-muted ap-cell-date">
                    {new Date(u.created_at).toLocaleDateString()}
                  </td>
                  <td data-label="Actions" className="ap-col-actions">
                    <div className="ap-row-actions">
                      <button type="button" onClick={() => setEditingUser(u)} className="ap-btn ap-btn--quiet">
                        Edit
                      </button>
                      {u.status !== 'deactivated' ? (
                        <button
                          type="button"
                          onClick={() => handleAction(u.id, 'deactivate')}
                          disabled={actionLoading === u.id}
                          className="ap-btn ap-btn--quiet ap-btn--warn"
                        >
                          Deactivate
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleAction(u.id, 'reactivate')}
                          disabled={actionLoading === u.id}
                          className="ap-btn ap-btn--quiet ap-btn--go"
                        >
                          Reactivate
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleAction(u.id, 'reset-password')}
                        disabled={actionLoading === u.id}
                        className="ap-btn ap-btn--quiet"
                      >
                        Reset PW
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(u.id)}
                        disabled={actionLoading === u.id}
                        className="ap-btn ap-btn--quiet ap-btn--danger"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="ap-pager">
          <button type="button" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} className="ap-btn ap-btn--quiet">Previous</button>
          <span className="ap-pager__state">Page {page} of {totalPages}</span>
          <button type="button" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} className="ap-btn ap-btn--quiet">Next</button>
        </div>
      )}

      {editingUser && (
        <EditUserModal
          user={editingUser}
          tenantSlug={tenantSlug}
          onClose={closeEditor}
          onSave={() => { setEditingUser(null); loadUsers(); }}
        />
      )}
    </section>
  );
}

function EditUserModal({ user, tenantSlug, onClose, onSave }: { user: User; tenantSlug: string; onClose: () => void; onSave: () => void }) {
  const [fullName, setFullName] = useState(user.full_name);
  const [specialty, setSpecialty] = useState(user.specialty || '');
  const [role, setRole] = useState(user.role);
  const [status, setStatus] = useState(user.status || 'active');
  const [saving, setSaving] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    const focusable = () => Array.from(
      node.querySelectorAll<HTMLElement>('input, select, button'),
    ).filter((el) => !el.hasAttribute('disabled'));
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/${tenantSlug}/admin/users/${user.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name: fullName, specialty, role, status }),
      });
      if (!res.ok) {
        const data = await res.json();
        alert(data.error || 'Failed');
        return;
      }
      onSave();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ap-modal-layer">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ap-edit-title"
        className="ap-modal"
      >
        <div className="ap-modal-head">
          <h2 id="ap-edit-title">Edit account</h2>
          <p>{user.full_name}</p>
        </div>
        <div className="ap-form-grid">
          <div className="ap-field">
            <label htmlFor="full-name" className="ap-label">Full name</label>
            <input id="full-name" value={fullName} onChange={e => setFullName(e.target.value)} className="ap-input" />
          </div>
          <div className="ap-field">
            <label htmlFor="specialty" className="ap-label">Specialty</label>
            <input id="specialty" value={specialty} onChange={e => setSpecialty(e.target.value)} className="ap-input" />
          </div>
          <div className="ap-field">
            <label htmlFor="role" className="ap-label">Role</label>
            <select id="role" value={role} onChange={e => setRole(e.target.value)} className="ap-select">
              {['resident', 'supervisor', 'director', 'institution_admin', 'admin'].map(r => (
                <option key={r} value={r}>{ROLE_LABEL[r] ?? r}</option>
              ))}
            </select>
          </div>
          <div className="ap-field">
            <label htmlFor="status" className="ap-label">Status</label>
            <select id="status" value={status} onChange={e => setStatus(e.target.value)} className="ap-select">
              {['active', 'pending', 'suspended', 'deactivated'].map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="ap-modal-foot">
          <button type="button" onClick={onClose} className="ap-btn ap-btn--quiet">Cancel</button>
          <button type="button" onClick={handleSave} disabled={saving} className="ap-btn ap-btn--primary">
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
    </div>
  );
}
