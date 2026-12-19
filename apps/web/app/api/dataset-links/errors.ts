import { NextResponse } from 'next/server';
import { DatasetLinkError } from '@koora/analytics';

export function datasetLinkErrorResponse(err: unknown): NextResponse {
  if (err instanceof DatasetLinkError) return NextResponse.json({ error: err.message }, { status: err.status });
  throw err;
}
