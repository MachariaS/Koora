import { describe, expect, it } from 'vitest';
import robots from '../../app/robots';
import sitemap from '../../app/sitemap';

describe('robots and sitemap', () => {
  it('lists only public pages in the sitemap', () => {
    const urls = sitemap().map((e) => e.url);
    expect(urls).toEqual(['https://koorahr.me', 'https://koorahr.me/privacy', 'https://koorahr.me/terms']);
  });

  it('keeps signed-in pages, the API and share links out of search', () => {
    const r = robots();
    const rule = Array.isArray(r.rules) ? r.rules[0] : r.rules;
    for (const path of ['/api/', '/share/', '/dashboard', '/settings']) expect(rule.disallow).toContain(path);
    expect(r.sitemap).toBe('https://koorahr.me/sitemap.xml');
  });
});
