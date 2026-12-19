import { NextResponse } from 'next/server';
import { CalculatedFieldError } from '@koora/analytics';

export function calculatedFieldErrorResponse(err: unknown): NextResponse {
  if (err instanceof CalculatedFieldError) return NextResponse.json({ error: err.message }, { status: err.status });
  throw err;
}
