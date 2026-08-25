import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'

export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, user: null }, { status: 401 })
  return NextResponse.json({ ok: true, user: session.user })
}
