// app/api/rotation/route.ts
//
// ROTATION-0001: stores a user's leverage rotations (base amount, rules, current position, ledger). One list per user, replaced whole.
// The browser sends the full list; it is cleaned by sanitizeRotations before it is stored. No orders are placed from here.

import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import Redis from 'ioredis';
import { sanitizeRotations } from '@/lib/rotation/rotationEngine';

const redis = new Redis(process.env.REDIS_URL!);
const key = (userId: string) => `rotation:${userId}`;

export async function GET(_req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = (session.user as any).id;
  try {
    const raw = await redis.get(key(userId));
    return NextResponse.json({ rotations: sanitizeRotations(raw ? JSON.parse(raw) : []) });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = (session.user as any).id;
  try {
    const body = await req.json();
    const rotations = sanitizeRotations(body?.rotations);
    await redis.set(key(userId), JSON.stringify(rotations));
    return NextResponse.json({ ok: true, rotations });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
