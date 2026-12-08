import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({
    name: 'Koora API',
    status: 'ok',
    timestamp: new Date().toISOString()
  });
}
