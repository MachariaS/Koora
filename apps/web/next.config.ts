import type { NextConfig } from 'next';
import path from 'path';

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.join(__dirname, '../../'),
  // Skip bundling these large server-only packages — use Node require() instead.
  // This eliminates the 50s first-compile delay caused by webpack trying to
  // bundle googleapis and prisma's native binaries.
  serverExternalPackages: ['googleapis', '@prisma/client', 'prisma'],
};

export default nextConfig;
