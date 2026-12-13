/** The public address of the site, used for canonical links, the sitemap and share previews. */
export const SITE_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://koorahr.me').replace(/\/$/, '');

/** Pages anyone can open without signing in. Everything else is private and kept out of search. */
export const PUBLIC_PAGES = [
  { path: '/', priority: 1, changeFrequency: 'weekly' },
  { path: '/privacy', priority: 0.3, changeFrequency: 'yearly' },
  { path: '/terms', priority: 0.3, changeFrequency: 'yearly' },
] as const;
