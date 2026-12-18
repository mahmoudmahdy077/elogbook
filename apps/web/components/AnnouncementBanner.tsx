import { createServiceRoleClient } from '@/lib/supabase/admin';
import { selectLiveAnnouncementsFromRpc, type LiveWebAnnouncement } from '@/lib/announcements/web-announcements';

const SEVERITY_STYLES: Record<LiveWebAnnouncement['severity'], React.CSSProperties> = {
  info: { background: '#eff6ff', borderColor: '#93c5fd', color: '#1e3a8a' },
  warning: { background: '#fffbeb', borderColor: '#fcd34d', color: '#78350f' },
  critical: { background: '#fef2f2', borderColor: '#fca5a5', color: '#7f1d1d' },
};

async function loadLiveAnnouncements(): Promise<LiveWebAnnouncement[]> {
  try {
    const admin = createServiceRoleClient();
    const { data, error } = await admin.rpc('get_active_web_announcements');
    if (error || !Array.isArray(data)) return [];
    return selectLiveAnnouncementsFromRpc(data);
  } catch {
    // Never block page rendering if announcements are unavailable.
    return [];
  }
}

/**
 * Server-rendered banner strip for active platform-wide announcements.
 * Shown across the web app; platform console still shows its own panel.
 */
export default async function AnnouncementBanner() {
  const announcements = await loadLiveAnnouncements();
  if (announcements.length === 0) return null;

  return (
    <div
      aria-label="Platform announcements"
      style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', padding: '0.5rem 1rem' }}
    >
      {announcements.map((a) => (
        <div
          key={a.id}
          role={a.severity === 'critical' ? 'alert' : 'status'}
          style={{
            border: '1px solid',
            borderRadius: '0.5rem',
            padding: '0.5rem 0.75rem',
            fontSize: '0.875rem',
            ...SEVERITY_STYLES[a.severity],
          }}
        >
          <strong style={{ marginRight: '0.5rem' }}>{a.title}</strong>
          <span>{a.body}</span>
        </div>
      ))}
    </div>
  );
}
