// Called by the Apps Script trigger (docs/google-apps-script/program-triggers.gs)
// in a loop while `remaining` is 1. Bearer PROGRAM_CRON_SECRET.
import { NextRequest, NextResponse } from 'next/server';
import { clampInt } from '@/lib/program/config';
import { runDailyProgramEmails } from '@/lib/program/emails';
import { isAuthorizedCron } from '@/lib/program/server';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

async function handle(request: NextRequest) {
  if (!isAuthorizedCron(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const limit = clampInt(request.nextUrl.searchParams.get('limit'), 1, 50, 15);
  try {
    return NextResponse.json(await runDailyProgramEmails(limit));
  } catch (error) {
    console.error('[program] daily cron', error);
    return NextResponse.json({ error: (error as Error).message || 'Daily run failed' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
