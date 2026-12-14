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
  const hidden = await buildPublicTournament(payload, slug, tenantId)
  if (!hidden) notFound()
  // The pools stay on the server until the reveal: only this tournament's organiser gets them
  // here. The check names the tournament just loaded, by id: checking the URL's slug apart let a
  // numeric slug ("2") be checked as tournament id 2 of another club.
  const manager = await requireTournamentManager({ headers: await headers() }, String(hidden.id))
  const tournament = manager
    ? await buildPublicTournament(payload, slug, tenantId, { pools: 'always' })
    : hidden
  if (!tournament) notFound()

  return <TvDraw slug={slug} initial={tournament} mode={mode === 'manual' ? 'manual' : 'auto'} />
}
