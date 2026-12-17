import { describe, it, expect } from 'vitest';
import {
  pageStatusLabel,
  parseDraftContent,
  validateNewPageInput,
} from '../site-pages';

describe('tenant site-page helpers', () => {
  it('accepts valid slug and defaults locale to en', () => {
    expect(validateNewPageInput(' about-us ', '')).toEqual({
      ok: true,
      slug: 'about-us',
      locale: 'en',
    });
    expect(validateNewPageInput('about-us', 'ar')).toEqual({
      ok: true,
      slug: 'about-us',
      locale: 'ar',
    });
  });

  it('rejects empty, uppercase, spaced, and leading-dash slugs', () => {
    for (const slug of ['', '   ', 'About', 'about us', '-about', 'about--us', 'about_us']) {
      const result = validateNewPageInput(slug, 'en');
      expect(result.ok).toBe(false);
    }
  });

  it('rejects an invalid locale', () => {
    expect(validateNewPageInput('about', 'english')).toEqual({
      ok: false,
      error: 'Locale must look like en or en-US.',
    });
  });

  it('parses only JSON objects as drafts', () => {
    expect(parseDraftContent('{"blocks":[]}')).toEqual({ ok: true, content: { blocks: [] } });
    expect(parseDraftContent('[1,2]').ok).toBe(false);
    expect(parseDraftContent('null').ok).toBe(false);
    expect(parseDraftContent('{oops}').ok).toBe(false);
  });

  it('labels pages by publish state', () => {
    expect(pageStatusLabel({ published_revision_id: null })).toBe('Draft only');
    expect(pageStatusLabel({ published_revision_id: 'rev-1' })).toBe('Published');
  });
});
