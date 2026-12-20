import type { SupabaseClient } from '@supabase/supabase-js';
import type { AnnouncementInput, WebAnnouncement } from './web-announcements';
import { parseWebAnnouncementRow } from './web-announcements';

export type ReadAnnouncementsResult =
  | { ok: true; announcements: WebAnnouncement[] }
  | { ok: false; error: string };

export async function readPlatformWebAnnouncements(
  admin: SupabaseClient,
): Promise<ReadAnnouncementsResult> {
  const { data, error } = await admin
    .from('platform_web_announcements')
    .select('id, title, body, severity, active, starts_at, expires_at, revision, tenant_id')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return { ok: false, error: error.message };
  const announcements: WebAnnouncement[] = [];
  for (const row of data ?? []) {
    const parsed = parseWebAnnouncementRow(row);
    if (parsed) announcements.push(parsed);
  }
  return { ok: true, announcements };
}

export interface SaveAnnouncementResult {
  ok: boolean;
  announcement?: WebAnnouncement;
  error?: string;
}

export async function savePlatformWebAnnouncement(
  admin: SupabaseClient,
  input: AnnouncementInput,
  actorId: string,
): Promise<SaveAnnouncementResult> {
  const { data, error } = await admin.rpc('save_platform_web_announcement', {
    p_id: input.id,
    p_title: input.title,
    p_body: input.body,
    p_severity: input.severity,
    p_active: input.active,
    p_starts_at: input.startsAt,
    p_expires_at: input.expiresAt,
    p_actor: actorId,
    p_tenant_id: input.tenantId,
  });
  if (error) return { ok: false, error: error.message };
  const parsed = parseWebAnnouncementRow(data);
  if (!parsed) return { ok: false, error: 'Announcement update returned no record' };
  return { ok: true, announcement: parsed };
}
