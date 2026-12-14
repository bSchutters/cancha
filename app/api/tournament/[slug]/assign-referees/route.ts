import type { NextRequest } from 'next/server'
import { assignRefereesRandomly } from '@/lib/tournament/orchestrator'
import { requireTournamentManager, runAction, unauthorized } from '@/lib/tournament/server'
import { withTournamentTransaction } from '@/lib/tournament/db-lock'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const auth = await requireTournamentManager(request, slug)
  if (!auth) return unauthorized()
  // Locked like the schedule: a referee draw must not interleave with a regenerated calendar.
  return runAction(() =>
    withTournamentTransaction(auth.payload, auth.tournamentId, (req) => assignRefereesRandomly(auth.payload, auth.tournamentId, req)),
  )
}
