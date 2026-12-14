import { notFound } from 'next/navigation'
import { headers } from 'next/headers'
import { getPayloadClient } from '@/lib/payload'
import { buildPublicTournament } from '@/lib/tournament/public-view'
import { resolveTenantId } from '@/lib/tournament/tenant'
import { requireTournamentManager } from '@/lib/tournament/server'
import { TvDraw } from '@/components/tournament/TvDraw'

export const dynamic = 'force-dynamic'

export default async function TournamentTvDrawPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ mode?: string }>
}) {
  const { slug } = await params
  const { mode } = await searchParams
  const payload = await getPayloadClient()
  const tenantId = await resolveTenantId(payload)
  // The pools stay on the server until the reveal: only this tournament's organiser gets them here.
  const manager = await requireTournamentManager({ headers: await headers() }, slug)
  const tournament = await buildPublicTournament(payload, slug, tenantId, { pools: manager ? 'always' : 'until-reveal' })
  if (!tournament) notFound()

  return <TvDraw slug={slug} initial={tournament} mode={mode === 'manual' ? 'manual' : 'auto'} />
}
