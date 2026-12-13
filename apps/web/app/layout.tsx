import './globals.css';
import type { Metadata } from 'next';
import { ClerkProvider } from '@clerk/nextjs';
import { Inter } from 'next/font/google';
import { SITE_URL } from '@/lib/site';

const inter = Inter({ subsets: ['latin'], display: 'swap', variable: '--font-inter' });

const DESCRIPTION =
  'People analytics for HR teams and leadership. Connect your data sources, map fields automatically, and get your analytics canvas.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: 'Koora — People Analytics', template: '%s · Koora' },
  description: DESCRIPTION,
  applicationName: 'Koora',
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    siteName: 'Koora',
    url: '/',
    title: 'Koora — People Analytics',
    description: DESCRIPTION,
    locale: 'en_GB',
  },
  twitter: { card: 'summary_large_image', title: 'Koora — People Analytics', description: DESCRIPTION },
  robots: { index: true, follow: true },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <ClerkProvider>
      <html lang="en" className={inter.variable}>
        <body suppressHydrationWarning>{children}</body>
      </html>
    </ClerkProvider>
  );
}
