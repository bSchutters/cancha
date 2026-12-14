'use client'

import Image from 'next/image'
import { cn } from '@/lib/utils'
import { useT } from '@/i18n/use-t'
import { localizeBracketLabel, localizeFeederName } from '@/lib/tournament/bracket-label'
import type { PublicMatch } from '@/lib/tournament/public-view'
import { toPercents, type MatchForecast } from '@/lib/tournament/match-forecast'

function TeamLine({
  name,
  logo,
  score,
  winner,
  penaltyWin,
}: {
  name: string | null
  logo: string | null
  score: number | null
  winner: boolean
  penaltyWin: boolean
}) {
  const t = useT()
  return (
    <div className={cn('flex items-center justify-between gap-3', winner && 'font-bold')}>
      <span className={cn('flex min-w-0 items-center gap-1.5', !name && 'italic text-muted-foreground')}>
        {logo && name && (
          <span className="relative h-5 w-5 shrink-0">
            <Image src={logo} alt={name} fill sizes="20px" unoptimized className="object-contain" />
          </span>
        )}
        <span className="truncate">{name ? localizeFeederName(name, t) : t('product.match.tbd')}</span>
        {penaltyWin && (
          <span className="shrink-0 rounded-sm bg-emerald-400/20 px-1 text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">
            {t('product.match.penaltyShort')}
          </span>
        )}
      </span>
      <span className="shrink-0 tabular-nums">{score ?? '-'}</span>
    </div>
  )
}

function ForecastBar({ match, forecast }: { match: PublicMatch; forecast: MatchForecast }) {
  const t = useT()
  const p = toPercents(forecast)
  const low = forecast.confidence === 'low'
  const segments = [
    { key: 'home', value: p.home, tone: low ? 'bg-muted-foreground/40' : 'bg-primary' },
    { key: 'draw', value: p.draw, tone: 'bg-muted-foreground/25' },
    { key: 'away', value: p.away, tone: low ? 'bg-muted-foreground/15' : 'bg-primary/40' },
  ].filter((s) => s.value > 0)
  return (
    <div className={cn('mt-2 border-t border-border pt-2 text-xs', low && 'text-muted-foreground')}>
      <p className="mb-1 flex items-baseline justify-between gap-2 text-muted-foreground">
        <span>{t(match.phase === 'group' ? 'product.match.forecast' : 'product.match.forecastAdvance')}</span>
        {low && <span className="italic">{t('product.match.forecastLow')}</span>}
      </p>
      <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
        {segments.map((s) => (
          <span key={s.key} className={s.tone} style={{ width: `${s.value}%` }} />
        ))}
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 tabular-nums">
        <span className="flex min-w-0 gap-1">
          <span className="truncate">{match.homeName}</span>
          <span className="shrink-0 font-semibold">{p.home}%</span>
        </span>
        {p.draw > 0 && (
          <span className="shrink-0">
            {t('product.match.forecastDraw')} <span className="font-semibold">{p.draw}%</span>
          </span>
        )}
        <span className="flex min-w-0 flex-row-reverse gap-1">
          <span className="truncate">{match.awayName}</span>
          <span className="shrink-0 font-semibold">{p.away}%</span>
        </span>
      </div>
    </div>
  )
}

export function MatchCard({ match, showMeta = true }: { match: PublicMatch; showMeta?: boolean }) {
  const t = useT()
  const finished = match.status === 'finished'
  const decided = finished && match.scoreHome != null && match.scoreAway != null
  const homeWin = decided && (match.scoreHome! > match.scoreAway! || match.penaltyWinner === 'home')
  const awayWin = decided && (match.scoreAway! > match.scoreHome! || match.penaltyWinner === 'away')

  return (
    <div className="rounded-lg border border-border bg-card p-3">
      {showMeta && (
        <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            {match.code && (
              <span className="rounded-sm bg-muted px-1.5 py-0.5 font-bold text-muted-foreground">{match.code}</span>
            )}
            {match.scheduledTime ?? ''}
            {match.court != null ? ` · ${t('product.court')} ${match.court}` : ''}
          </span>
          <span>
            {match.groupLabel ? `${t('product.poolLabel')} ${match.groupLabel}` : localizeBracketLabel(match.bracketLabel, t)}
            {finished ? '' : ` · ${t('product.match.upcoming')}`}
          </span>
        </div>
      )}
      <div className="space-y-1">
        <TeamLine
          name={match.homeName}
          logo={match.homeLogoUrl}
          score={match.scoreHome}
          winner={homeWin}
          penaltyWin={match.penaltyWinner === 'home'}
        />
        <TeamLine
          name={match.awayName}
          logo={match.awayLogoUrl}
          score={match.scoreAway}
          winner={awayWin}
          penaltyWin={match.penaltyWinner === 'away'}
        />
      </div>
      {match.setScores.length > 0 && (
        <p className="mt-1.5 text-center text-xs tabular-nums text-muted-foreground">
          {match.setScores.map((s, i) => (
            <span key={i} className="mx-1">
              {s.home}-{s.away}
            </span>
          ))}
        </p>
      )}
      {!finished && match.forecast && <ForecastBar match={match} forecast={match.forecast} />}
      {match.refereeName && (
        <p className="mt-1 text-xs text-muted-foreground">
          {t('product.match.referee')} : {match.refereeName}
        </p>
      )}
    </div>
  )
}

export function MatchesByRound({ matches }: { matches: PublicMatch[] }) {
  const t = useT()
  const rounds = new Map<number, PublicMatch[]>()
  for (const m of matches) {
    const r = m.round ?? 0
    const arr = rounds.get(r) ?? []
    arr.push(m)
    rounds.set(r, arr)
  }
  const sortedRounds = [...rounds.entries()].sort(([a], [b]) => a - b)

  return (
    <div className="space-y-6">
      {sortedRounds.map(([round, list]) => (
        <div key={round}>
          <h3 className="mb-2 flex items-baseline gap-2 text-lg font-bold">
            {t('product.round')} {round}
            {list[0]?.scheduledTime && (
              <span className="text-sm font-normal text-muted-foreground">{list[0].scheduledTime}</span>
            )}
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {list
              .sort((a, b) => (a.court ?? 0) - (b.court ?? 0))
              .map((m) => (
                <MatchCard key={String(m.id)} match={m} showMeta={false} />
              ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** Finals (knockout + classification) grouped by their round label, for the calendar. */
export function MatchesByLabel({ matches }: { matches: PublicMatch[] }) {
  const t = useT()
  const byLabel = new Map<string, PublicMatch[]>()
  for (const m of matches) {
    const label = m.bracketLabel ?? t('product.finalsPhase')
    byLabel.set(label, [...(byLabel.get(label) ?? []), m])
  }
  // Order by the earliest scheduled time of each group.
  const groups = [...byLabel.entries()].sort(
    ([, a], [, b]) => (a[0]?.scheduledTime ?? '').localeCompare(b[0]?.scheduledTime ?? ''),
  )

  return (
    <div className="space-y-6">
      {groups.map(([label, list]) => (
        <div key={label}>
          <h3 className="mb-2 flex items-baseline gap-2 text-lg font-bold">
            {localizeBracketLabel(label, t)}
            {list[0]?.scheduledTime && (
              <span className="text-sm font-normal text-muted-foreground">{list[0].scheduledTime}</span>
            )}
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {list.map((m) => (
              <MatchCard key={String(m.id)} match={m} showMeta={false} />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
