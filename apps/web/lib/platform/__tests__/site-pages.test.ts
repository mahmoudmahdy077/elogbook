import { describe, it, expect } from 'vitest';
import { pageStatusLabel, validatePlatformPageInput } from '../site-pages';

describe('platform site-page helpers', () => {
  it('accepts valid slug and defaults locale to en', () => {
    expect(validatePlatformPageInput(' about ', '')).toEqual({ ok: true, slug: 'about', locale: 'en' });
    expect(validatePlatformPageInput('about', 'ar')).toEqual({ ok: true, slug: 'about', locale: 'ar' });
  });

  it('rejects invalid slugs and locales', () => {
    expect(validatePlatformPageInput('', 'en').ok).toBe(false);
    expect(validatePlatformPageInput('Bad Slug', 'en').ok).toBe(false);
    expect(validatePlatformPageInput('about', 'english').ok).toBe(false);
  });

  it('labels publish state', () => {
    expect(pageStatusLabel({ published_revision_id: null })).toBe('Draft only');
    expect(pageStatusLabel({ published_revision_id: 'rev-1' })).toBe('Published');
  });
});
