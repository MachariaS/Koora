import { NextResponse } from 'next/server';
import { DimensionError } from '@koora/analytics';

export function dimensionErrorResponse(err: unknown): NextResponse {
  if (err instanceof DimensionError) return NextResponse.json({ error: err.message }, { status: err.status });
  throw err;
}
