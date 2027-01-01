import { vi } from 'vitest';
import { useTestDatabase as pointAtTestDatabase } from '@koora/db/src/testing';

// Tests that use a real database only ever reach the throwaway one.
pointAtTestDatabase();

// Route tests mock @koora/db with only the calls each route makes. The audit
// log (F4.5) is recorded beside every change, so stub it here; a test can
// import `audit` from '@/lib/audit' to check what was recorded.
vi.mock('@/lib/audit', () => ({ audit: vi.fn(async () => undefined) }));
