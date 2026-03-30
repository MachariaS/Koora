import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({
    name: 'Talent Analytics API',
    status: 'ok',
    timestamp: new Date().toISOString()
  });
}
