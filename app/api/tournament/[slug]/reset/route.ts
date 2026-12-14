import type { NextRequest } from 'next/server'
import { resetTournament } from '@/lib/tournament/orchestrator'
import { requireTournamentManager, runAction, unauthorized } from '@/lib/tournament/server'
import { withTournamentTransaction } from '@/lib/tournament/db-lock'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const auth = await requireTournamentManager(request, slug)
  if (!auth) return unauthorized()
  // Same lock as the draw and the generators: a reset must not interleave with them.
  return runAction(() => withTournamentTransaction(auth.payload, auth.tournamentId, (req) => resetTournament(auth.payload, auth.tournamentId, req)))
}
