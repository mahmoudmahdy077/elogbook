'use client';

import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/Toast';

interface User {
  id: string;
  user_id: string;
  full_name: string;
  role: string;
  specialty: string | null;
  tenant_id: string;
  tenants?: { name: string; slug: string };
}

interface UserManagerProps {
  tenantId: string;
  users: User[];
  currentUserRole: string;
}

const ROLE_LABEL: Record<string, string> = {
  resident: 'Resident',
  supervisor: 'Supervisor',
  director: 'Director',
  institution_admin: 'Institution admin',
  admin: 'Admin',
};

export default function UserManager({ tenantId, users: initialUsers, currentUserRole: _currentUserRole }: UserManagerProps) {
  const [users, setUsers] = useState<User[]>(initialUsers || []);
  const [loading, setLoading] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [newRole, setNewRole] = useState('');
  const { show: showToast } = useToast();
  const supabase = createClient();

  async function loadUsers() {
    setLoading(true);
    const { data } = await supabase
      .from('profiles')
      .select('*, tenants!inner(name, slug)')
      .eq('tenant_id', tenantId)
      .order('full_name');
    setUsers(data || []);
    setLoading(false);
  }

  async function handleRoleChange(userId: string, role: string) {
    const { error } = await supabase
      .from('profiles')
      .update({ role })
      .eq('id', userId);

    if (error) {
      showToast('Failed to update role', 'error');
    } else {
      showToast('Role updated successfully', 'success');
      setEditingUser(null);
      loadUsers();
    }
  }

  async function handleDeactivate(userId: string) {
    if (!confirm('Are you sure you want to deactivate this user?')) return;

    // Soft-delete: profiles.status supports active/pending/suspended/deactivated
    // (migration 20260818140000_admin_user_management.sql).
    const { error } = await supabase
      .from('profiles')
      .update({ status: 'deactivated' })
      .eq('id', userId);

    if (error) {
      showToast('Failed to deactivate user', 'error');
    } else {
      showToast('User deactivated', 'success');
      loadUsers();
    }
  }

  return (
    <div className="ap-roster">
      <div className="ap-roster-head">
        <div>
          <h3>Quick role change</h3>
          <p>Change a role or deactivate an account in place. The directory above adds search, filters and deletion.</p>
        </div>
        <div className="ap-roster-count">{users.length} users</div>
      </div>

      {loading ? (
        <div className="ap-skeleton" aria-busy="true" aria-label="Loading accounts">
          {[0, 1, 2].map((i) => (
            <div key={i} className="ap-skeleton__row" />
          ))}
        </div>
      ) : users.length === 0 ? (
        <div className="ap-empty">
          <p className="ap-empty__title">No accounts found</p>
          <p className="ap-empty__body">Invite the first person from the Invites page.</p>
        </div>
      ) : (
        <div className="ap-table-wrap">
          <table className="ap-table ap-table--roster">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Institution</th>
                <th scope="col">Role</th>
                <th scope="col">Specialty</th>
                <th scope="col" className="ap-col-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td data-label="Name">
                    <span className="ap-name">{user.full_name || 'N/A'}</span>
                  </td>
                  <td data-label="Institution" className="ap-cell-muted">{user.tenants?.name || 'N/A'}</td>
                  <td data-label="Role">
                    {editingUser?.id === user.id ? (
                      <select
                        aria-label={`Role for ${user.full_name || 'this account'}`}
                        value={newRole}
                        onChange={(e) => setNewRole(e.target.value)}
                        className="ap-select ap-select--inline"
                      >
                        <option value="resident">Resident</option>
                        <option value="supervisor">Supervisor</option>
                        <option value="director">Director</option>
                        <option value="institution_admin">Institution Admin</option>
                        <option value="admin">Admin</option>
                      </select>
                    ) : (
                      <span className="ap-chip ap-chip--role">{ROLE_LABEL[user.role] ?? user.role}</span>
                    )}
                  </td>
                  <td data-label="Specialty" className="ap-cell-muted ap-cell-specialty">{user.specialty || '—'}</td>
                  <td data-label="Actions" className="ap-col-actions">
                    {editingUser?.id === user.id ? (
                      <div className="ap-row-actions">
                        <button
                          type="button"
                          onClick={() => handleRoleChange(user.id, newRole)}
                          className="ap-btn ap-btn--quiet ap-btn--go"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingUser(null)}
                          className="ap-btn ap-btn--quiet"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="ap-row-actions">
                        <button
                          type="button"
                          onClick={() => { setEditingUser(user); setNewRole(user.role); }}
                          className="ap-btn ap-btn--quiet"
                        >
                          Edit Role
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeactivate(user.id)}
                          className="ap-btn ap-btn--quiet ap-btn--danger"
                        >
                          Deactivate
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
