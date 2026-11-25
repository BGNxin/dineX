import { NextResponse } from 'next/server';
import { currentUser, db, hasSessionCookie, publicUser } from '@/lib/server/auth';

export async function GET() {
  try {
    const pool = db();
    const user = await currentUser(pool);
    if (!user) {
      return NextResponse.json(
        { user: null, sessionEnded: await hasSessionCookie() },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const { rows } = await pool.query('SELECT business_name FROM dinex_business_profile WHERE id=1');
    if (!rows[0]) throw new Error('Business profile is not configured.');
    return NextResponse.json(
      { user: publicUser(user, rows[0].business_name) },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('Session lookup failed:', error);
    return NextResponse.json(
      { user: null, error: 'Database unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
