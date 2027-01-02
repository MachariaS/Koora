import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: ['/', '/privacy', '/terms'],
      // Signed-in pages, the API and share links hold customer data: never crawl them.
      disallow: ['/api/', '/share/', '/dashboard', '/reports', '/alerts', '/data-sources', '/data-quality', '/imports', '/settings', '/profile', '/admin', '/sign-in', '/sign-up'],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
