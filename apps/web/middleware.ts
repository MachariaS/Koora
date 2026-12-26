import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { adminRoute, consolePath } from '@/lib/adminHost';

const isPublicRoute = createRouteMatcher([
  '/',
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/privacy',
  '/terms',
  '/robots.txt',
  '/sitemap.xml',
  '/opengraph-image(.*)',
  '/api/webhooks(.*)',
  '/api/health',
  // Read-only share links (F4.3): each request checks the link itself.
  '/share/(.*)',
  '/api/public/(.*)',
]);

const isApiRoute = createRouteMatcher(['/api(.*)', '/trpc(.*)']);

export default clerkMiddleware(async (auth, request) => {
  // The admin console (O5) answers only on its own host when ADMIN_HOST is set.
  // Staff access itself is checked on every console page and API route.
  const route = adminRoute(request.headers.get('host'), request.nextUrl.pathname, process.env.ADMIN_HOST);
  if (route === 'not_found') return new NextResponse('Not found', { status: 404 });
  if (route === 'console_home') return NextResponse.redirect(new URL('/', request.url));
  if (!isPublicRoute(request)) {
    // An API call whose session has ended gets a 401 the browser can act on,
    // not the 404 auth.protect() gives, which reads as missing data (K12).
    if (isApiRoute(request) && !(await auth()).userId) {
      return NextResponse.json({ error: 'Your session has ended. Sign in again.' }, { status: 401 });
    }
    await auth.protect();
  }
  if (route === 'rewrite') {
    const url = request.nextUrl.clone();
    url.pathname = consolePath(url.pathname);
    return NextResponse.rewrite(url);
  }
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
  ],
};
