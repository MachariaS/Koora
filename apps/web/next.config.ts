import type { NextConfig } from 'next';
import path from 'path';

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.join(__dirname, '../../'),
  // Skip bundling these large server-only packages — use Node require() instead.
  // This eliminates the 50s first-compile delay caused by webpack trying to
  // bundle googleapis and prisma's native binaries.
  serverExternalPackages: ['googleapis', '@prisma/client', 'prisma'],
  // pnpm keeps Prisma's generated client (and its native query engine) deep in
  // node_modules/.pnpm, which Vercel's file tracing misses. Ship it explicitly.
  outputFileTracingIncludes: {
    '/**/*': ['../../node_modules/.pnpm/@prisma+client*/node_modules/.prisma/client/**/*'],
  },
};

export default nextConfig;
