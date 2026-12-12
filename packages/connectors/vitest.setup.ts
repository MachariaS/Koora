import { randomBytes } from 'node:crypto';
import { useTestDatabase } from '@koora/db/src/testing';

useTestDatabase();
// A throwaway key so connector tests can seal and open credentials.
process.env.CREDENTIALS_KEYS ??= `1:${randomBytes(32).toString('base64')}`;
