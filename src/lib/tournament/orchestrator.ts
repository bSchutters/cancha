import type { Payload } from 'payload'
import { drawGroups, maxGroupsFor, MIN_GROUP_SIZE } from './draw'
import { buildSchedule, buildScheduleMaps } from './schedule'
import { computeStandings } from './standings'
import { setsWon } from './sets'
import { getSportProfile } from '../sport'
import { makeRng, shuffle } from './rng'
import { pairSwissRound, type SwissMatchResult } from './swiss'
import { rankAll, generateKnockout, type RankingDepth } from './bracket'
import { generateDoubleElim as buildDoubleElim, isPowerOfTwo } from './double-elim'
import { refereePoolWhere } from './referees'
import type { TxReq } from './db-lock'
import type {
  CourtConfig,
  DrawnGroup,
  Id,
  MatchResult,
  QualifiedTeam,
  TeamRef,
  TimeParams,
} from './types'

export class TournamentError extends Error {
  constructor(
    public code: string,
    message: string,
    /** Values the client needs to word the error in the user's language. */
    public details?: Record<string, number | string>,
  ) {
    super(message)
    this.name = 'TournamentError'
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDoc = Record<string, any>

async function loadTournament(payload: Payload, id: Id, req?: TxReq): Promise<AnyDoc> {
  // disableErrors: only a missing tournament is NOT_FOUND; a database error stays an error.
  const tournament = await payload.findByID({ collection: 'tournaments', id: id as number, req, disableErrors: true })
  if (!tournament) throw new TournamentError('NOT_FOUND', 'Tournoi introuvable')
  return tournament as AnyDoc
}

async function confirmedTeams(payload: Payload, tournamentId: Id, req?: TxReq): Promise<AnyDoc[]> {
  const res = await payload.find({
    collection: 'tournament-teams',
    where: {
      and: [
        { tournament: { equals: tournamentId } },
        { registration_status: { equals: 'confirmed' } },
      ],
    },
    limit: 1000,
    depth: 0,
    req,
  })
  return res.docs
}

function courtConfigOf(t: AnyDoc): CourtConfig {
  return {
    multiCourt: Boolean(t.multi_court),
    numCourts: t.num_courts ?? 1,
    assignment: t.court_assignment === 'random' ? 'random' : 'fixed',
  }
}

function timeParamsOf(t: AnyDoc): TimeParams {
  return {
    startTime: t.start_time || '09:00',
    matchDurationMin: t.match_duration_min ?? 15,
    gapBetweenMatchesMin: t.gap_between_matches_min ?? 5,
    mealBreakStart: t.meal_break_start || null,
    mealBreakDurationMin: t.meal_break_duration_min ?? 0,
  }
}

function scheduleConfigOf(t: AnyDoc) {
  return {
    timeParams: timeParamsOf(t),
    finalsMatchDurationMin: t.finals_match_duration_min ?? null,
    multiCourt: Boolean(t.multi_court),
    numCourts: t.num_courts ?? 1,
    finalsStartTime: t.finals_start_time || null,
  }
}

function rankingDepthOf(t: AnyDoc): RankingDepth {
  if (t.ranking_depth === 'qualifiers_only') return 'qualifiers_only'
  if (t.ranking_depth === 'top_k') return { topK: t.ranking_top_k ?? 8 }
  return 'full'
}

/**
 * Draw: distribute confirmed teams into groups, persist `group_label`, set status.
 * With `req` (a transaction), every write joins it: a failure halfway leaves no half-drawn pools.
 */
export async function runDraw(payload: Payload, tournamentId: Id, req?: TxReq) {
  const tournament = await loadTournament(payload, tournamentId, req)
  const teams = await confirmedTeams(payload, tournamentId, req)
  // Never a pool of 2 (or 1): the balanced draw gives each pool floor(teams / pools) or one more.
  if (teams.length < tournament.num_groups * MIN_GROUP_SIZE) {
    const maxGroups = maxGroupsFor(teams.length)
    throw new TournamentError(
      'POOLS_TOO_SMALL',
      maxGroups > 0
        ? `${teams.length} équipes confirmées ne remplissent pas ${tournament.num_groups} poules d’au moins ${MIN_GROUP_SIZE} : passez à ${maxGroups} poule(s) au plus.`
        : `Il faut au moins ${MIN_GROUP_SIZE} équipes confirmées pour un tirage (${teams.length} aujourd’hui).`,
      { teams: teams.length, groups: tournament.num_groups, maxGroups, minSize: MIN_GROUP_SIZE },
    )
  }

  // Guard: a schedule already exists → re-drawing would orphan it. Reset first.
  const existingMatches = await groupPhaseMatches(payload, tournamentId, req)
  if (existingMatches.length > 0) {
    throw new TournamentError(
      'PRECONDITION_FAILED',
      'Le calendrier existe déjà. Réinitialisez le tournoi avant de relancer le tirage.',
    )
  }

  const refs: TeamRef[] = teams.map((t) => ({ id: t.id, name: t.name }))
  const groups = drawGroups(refs, tournament.num_groups)

  for (const group of groups) {
    for (const team of group.teams) {
      await payload.update({
        collection: 'tournament-teams',
        id: team.id as number,
        data: { group_label: group.label },
        req,
      })
    }
  }

  await payload.update({
    collection: 'tournaments',
    id: tournamentId as number,
    // Pools start hidden from the public until explicitly revealed (TV ceremony).
    data: { status: 'draw_done', draw_revealed: false },
    req,
  })

  return { groups: groups.map((g) => ({ label: g.label, teams: g.teams.map((t) => t.name) })) }
}

async function groupPhaseMatches(payload: Payload, tournamentId: Id, req?: TxReq): Promise<AnyDoc[]> {
  const res = await payload.find({
    collection: 'tournament-matches',
    where: {
      and: [{ tournament: { equals: tournamentId } }, { phase: { equals: 'group' } }],
    },
    limit: 2000,
    depth: 0,
    req,
  })
  return res.docs
}

/**
 * Generate the group-stage schedule. Idempotent while no score has been entered.
 * With `req` (a transaction), the old matches' deletion and the new ones' creation commit together.
 */
export async function generateSchedule(payload: Payload, tournamentId: Id, req?: TxReq) {
  const tournament = await loadTournament(payload, tournamentId, req)
  const teams = await confirmedTeams(payload, tournamentId, req)

  const grouped = new Map<string, TeamRef[]>()
  for (const t of teams) {
    if (!t.group_label) continue
    const arr = grouped.get(t.group_label) ?? []
    arr.push({ id: t.id, name: t.name })
    grouped.set(t.group_label, arr)
  }
  if (grouped.size === 0) {
    throw new TournamentError('PRECONDITION_FAILED', 'Lancez le tirage avant de générer le calendrier')
  }

  // Refuse to wipe matches that already have scores.
  const existing = await groupPhaseMatches(payload, tournamentId, req)
  const hasScores = existing.some((m) => typeof m.score_home === 'number' || typeof m.score_away === 'number')
  if (hasScores) {
    throw new TournamentError('PRECONDITION_FAILED', 'Des scores sont déjà saisis : régénération bloquée')
  }
  for (const m of existing) {
    await payload.delete({ collection: 'tournament-matches', id: m.id, req })
  }

  const groups: DrawnGroup[] = [...grouped.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, t]) => ({ label, teams: t }))

  const scheduled = buildSchedule(groups, courtConfigOf(tournament), timeParamsOf(tournament), Date.now())

  for (const sm of scheduled) {
    await payload.create({
      collection: 'tournament-matches',
      data: {
        tournament: tournamentId,
        phase: 'group',
        group_label: sm.groupLabel,
        round: sm.round,
        court: sm.court ?? undefined,
        scheduled_time: sm.scheduledTime,
        home_team: sm.homeTeamId,
        away_team: sm.awayTeamId,
        fairplay_winner: 'none',
        status: 'scheduled',
      },
      req,
    })
  }

  if (tournament.referee_assignment === 'random') {
    const refs = await loadReferees(payload, tournament, req)
    if (refs.length > 0) {
      const created = await groupPhaseMatches(payload, tournamentId, req)
      await assignRefereesNoClash(payload, created, refs, req)
    }
  }

  // Status follows progress automatically: a generated calendar means the
  // tournament is live. The beforeChange hook keeps a single tournament live.
  if (tournament.status !== 'finished' && tournament.status !== 'archived') {
    await payload.update({ collection: 'tournaments', id: tournamentId, data: { status: 'live' }, req })
  }

  return { created: scheduled.length, groups: groups.length }
}

/**
 * Generate the knockout bracket + classification matches once all group matches are played.
 * With `req` (a transaction), the matches and their links commit together, like the draw.
 */
export async function generateKnockoutPhase(payload: Payload, tournamentId: Id, req?: TxReq) {
  const tournament = await loadTournament(payload, tournamentId, req)
  if (tournament.format === 'league') {
    throw new TournamentError('PRECONDITION_FAILED', 'Ce tournoi est un championnat : il n’a pas de phase finale.')
  }
  const teams = await confirmedTeams(payload, tournamentId, req)
  const groupMatches = await groupPhaseMatches(payload, tournamentId, req)

  if (groupMatches.length === 0) {
    throw new TournamentError('PRECONDITION_FAILED', 'Aucun match de poule généré')
  }
  // Guard: don't regenerate the bracket on top of an existing one.
  const existingFinals = await payload.find({
    req,
    collection: 'tournament-matches',
    where: {
      and: [
        { tournament: { equals: tournamentId } },
        { or: [{ phase: { equals: 'knockout' } }, { phase: { equals: 'classification' } }] },
      ],
    },
    limit: 1,
    depth: 0,
  })
  if (existingFinals.docs.length > 0) {
    throw new TournamentError(
      'PRECONDITION_FAILED',
      'La phase finale existe déjà. Réinitialisez-la avant de régénérer.',
    )
  }
  const unfinished = groupMatches.filter((m) => m.status !== 'finished')
  if (unfinished.length > 0) {
    throw new TournamentError(
      'PRECONDITION_FAILED',
      `${unfinished.length} match(s) de poule sans score : terminez les poules d’abord`,
    )
  }

  // Standings per group → qualified / non-qualified.
  const teamsByGroup = new Map<string, TeamRef[]>()
  const idToName = new Map<Id, string>()
  for (const t of teams) {
    idToName.set(t.id, t.name)
    if (!t.group_label) continue
    const arr = teamsByGroup.get(t.group_label) ?? []
    arr.push({ id: t.id, name: t.name })
    teamsByGroup.set(t.group_label, arr)
  }

  const qualified: QualifiedTeam[] = []
  const nonQualified: QualifiedTeam[] = []
  const qpg = tournament.qualifiers_per_group ?? 2

  for (const [label, groupTeams] of [...teamsByGroup.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const results: MatchResult[] = groupMatches
      .filter((m) => m.group_label === label)
      .map((m) => ({
        homeTeamId: idOf(m.home_team),
        awayTeamId: idOf(m.away_team),
        scoreHome: m.score_home ?? null,
        scoreAway: m.score_away ?? null,
        fairplayWinner: m.fairplay_winner ?? 'none',
      }))
    const standing = computeStandings(groupTeams, results, getSportProfile(tournament.sport))
    standing.forEach((s) => {
      const entry: QualifiedTeam = {
        teamId: s.teamId,
        teamName: s.teamName,
        group: label,
        rankInGroup: s.rank,
      }
      if (s.rank <= qpg) qualified.push(entry)
      else nonQualified.push(entry)
    })
  }

  // Generate the full exact-ranking bracket family (knockout + consolations +
  // placement), honouring the configured ranking depth.
  const all = rankAll(qualified, nonQualified, teamsByGroup.size, qpg, rankingDepthOf(tournament))

  // Compute finals times + courts via the multi-chain scheduler (keys as ids).
  const { scheduleOf } = buildScheduleMaps(
    [
      ...groupMatches.map((m) => ({ id: `g-${m.id}`, phase: 'group', round: m.round ?? null })),
      ...all.map((b) => ({
        id: b.key,
        phase: b.phase,
        round: b.round,
        bracketLabel: b.bracketLabel,
        nextMatchId: b.nextMatchKey,
        loserNextMatchId: b.loserNextMatchKey,
      })),
    ],
    scheduleConfigOf(tournament),
  )

  // First pass: create matches, remember key → created id.
  const keyToId = new Map<string, number>()
  for (const b of all) {
    const sched = scheduleOf({ id: b.key, phase: b.phase, round: b.round })
    const created = await payload.create({
      req,
      collection: 'tournament-matches',
      data: {
        tournament: tournamentId,
        phase: b.phase,
        bracket_label: b.bracketLabel,
        round: b.round,
        scheduled_time: sched.time ?? undefined,
        court: sched.court ?? undefined,
        home_team: b.homeTeamId ?? undefined,
        away_team: b.awayTeamId ?? undefined,
        fairplay_winner: 'none',
        status: 'scheduled',
      },
    })
    keyToId.set(b.key, created.id as number)
  }

  // Second pass: wire progression + source links.
  for (const b of all) {
    const data: AnyDoc = {}
    if (b.nextMatchKey && keyToId.has(b.nextMatchKey)) {
      data.next_match = keyToId.get(b.nextMatchKey)
      data.next_slot = b.nextSlot
    }
    if (b.loserNextMatchKey && keyToId.has(b.loserNextMatchKey)) {
      data.loser_next_match = keyToId.get(b.loserNextMatchKey)
      data.loser_next_slot = b.loserNextSlot
    }
    if (b.homeSourceKey && keyToId.has(b.homeSourceKey)) data.home_source_match = keyToId.get(b.homeSourceKey)
    if (b.awaySourceKey && keyToId.has(b.awaySourceKey)) data.away_source_match = keyToId.get(b.awaySourceKey)
    if (Object.keys(data).length > 0) {
      await payload.update({ req, collection: 'tournament-matches', id: keyToId.get(b.key)!, data })
    }
  }

  if (tournament.referee_assignment === 'random') {
    const refs = await loadReferees(payload, tournament, req)
    if (refs.length > 0) {
      const finals = await payload.find({
        req,
        collection: 'tournament-matches',
        where: {
          and: [
            { tournament: { equals: tournamentId } },
            { or: [{ phase: { equals: 'knockout' } }, { phase: { equals: 'classification' } }] },
          ],
        },
        limit: 2000,
        depth: 0,
      })
      await assignRefereesNoClash(payload, finals.docs as AnyDoc[], refs, req)
    }
  }

  const koCount = all.filter((b) => b.phase === 'knockout').length
  const clCount = all.filter((b) => b.phase === 'classification').length
  return { knockout: koCount, classification: clCount, qualified: qualified.length }
}

/**
 * Single-elimination format: seed ALL confirmed teams straight into one knockout
 * bracket (random draw, byes for non-powers-of-two), schedule it, go live. No
 * group phase. Winner propagation is handled by the match afterChange hook, same
 * as the groups→knockout bracket.
 */
export async function generateSingleElim(payload: Payload, tournamentId: Id, req?: TxReq) {
  const tournament = await loadTournament(payload, tournamentId, req)
  if (tournament.format !== 'single_elim') {
    throw new TournamentError('PRECONDITION_FAILED', 'Ce tournoi n’est pas en élimination directe.')
  }
  const existing = await payload.find({
    req,
    collection: 'tournament-matches',
    where: { tournament: { equals: tournamentId } },
    limit: 1,
    depth: 0,
  })
  if (existing.docs.length > 0) {
    throw new TournamentError('PRECONDITION_FAILED', 'Le tableau existe déjà. Réinitialisez-le avant de régénérer.')
  }
  const teamDocs = await confirmedTeams(payload, tournamentId, req)
  if (teamDocs.length < 2) {
    throw new TournamentError('PRECONDITION_FAILED', 'Au moins 2 équipes confirmées sont nécessaires.')
  }

  // Random seeding: shuffle, then treat the order as seeds 1..N of a single group.
  const seeded = shuffle(
    teamDocs.map((t) => ({ id: t.id as Id, name: String(t.name) })),
    makeRng(Date.now()),
  )
  const qualified: QualifiedTeam[] = seeded.map((t, i) => ({
    teamId: t.id,
    teamName: t.name,
    group: 'A',
    rankInGroup: i + 1,
  }))
  const all = generateKnockout(qualified, 1, qualified.length)

  const { scheduleOf } = buildScheduleMaps(
    all.map((b) => ({
      id: b.key,
      phase: b.phase,
      round: b.round,
      bracketLabel: b.bracketLabel,
      nextMatchId: b.nextMatchKey,
      loserNextMatchId: b.loserNextMatchKey,
    })),
    scheduleConfigOf(tournament),
  )

  const keyToId = new Map<string, number>()
  for (const b of all) {
    const sched = scheduleOf({ id: b.key, phase: b.phase, round: b.round })
    const created = await payload.create({
      req,
      collection: 'tournament-matches',
      data: {
        tournament: tournamentId,
        phase: b.phase,
        bracket_label: b.bracketLabel,
        round: b.round,
        scheduled_time: sched.time ?? undefined,
        court: sched.court ?? undefined,
        home_team: b.homeTeamId ?? undefined,
        away_team: b.awayTeamId ?? undefined,
        fairplay_winner: 'none',
        status: 'scheduled',
      },
    })
    keyToId.set(b.key, created.id as number)
  }
  for (const b of all) {
    const data: AnyDoc = {}
    if (b.nextMatchKey && keyToId.has(b.nextMatchKey)) {
      data.next_match = keyToId.get(b.nextMatchKey)
      data.next_slot = b.nextSlot
    }
    if (b.loserNextMatchKey && keyToId.has(b.loserNextMatchKey)) {
      data.loser_next_match = keyToId.get(b.loserNextMatchKey)
      data.loser_next_slot = b.loserNextSlot
    }
    if (b.homeSourceKey && keyToId.has(b.homeSourceKey)) data.home_source_match = keyToId.get(b.homeSourceKey)
    if (b.awaySourceKey && keyToId.has(b.awaySourceKey)) data.away_source_match = keyToId.get(b.awaySourceKey)
    if (Object.keys(data).length > 0) {
      await payload.update({ req, collection: 'tournament-matches', id: keyToId.get(b.key)!, data })
    }
  }

  await payload.update({ req, collection: 'tournaments', id: tournamentId, data: { status: 'live' } })
  return { matches: all.length }
}

/**
 * Dispatch the "Générer le tableau" action to the right bracket builder based on
 * the tournament's format (single vs double elimination).
 */
export async function generateBracket(payload: Payload, tournamentId: Id, req?: TxReq) {
  const tournament = await loadTournament(payload, tournamentId, req)
  if (tournament.format === 'double_elim') return generateDoubleElim(payload, tournamentId, req)
  return generateSingleElim(payload, tournamentId, req)
}

/**
 * Double-elimination format: seed ALL confirmed teams into a winners + losers
 * draw. Everyone starts in the winners bracket; a first loss demotes to the
 * losers bracket, a second loss eliminates. Winner AND loser propagation are
 * both handled by the match afterChange hook (loser routing already exists for
 * 3rd-place matches), so we only persist the links. Power-of-two fields only.
 */
export async function generateDoubleElim(payload: Payload, tournamentId: Id, req?: TxReq) {
  const tournament = await loadTournament(payload, tournamentId, req)
  if (tournament.format !== 'double_elim') {
    throw new TournamentError('PRECONDITION_FAILED', 'Ce tournoi n’est pas en double élimination.')
  }
  const existing = await payload.find({
    req,
    collection: 'tournament-matches',
    where: { tournament: { equals: tournamentId } },
    limit: 1,
    depth: 0,
  })
  if (existing.docs.length > 0) {
    throw new TournamentError('PRECONDITION_FAILED', 'Le tableau existe déjà. Réinitialisez-le avant de régénérer.')
  }
  const teamDocs = await confirmedTeams(payload, tournamentId, req)
  if (!isPowerOfTwo(teamDocs.length)) {
    throw new TournamentError(
      'PRECONDITION_FAILED',
      'La double élimination demande un nombre d’équipes en puissance de deux (4, 8, 16…).',
    )
  }

  const seeded = shuffle(
    teamDocs.map((t) => ({ id: t.id as Id, name: String(t.name) })),
    makeRng(Date.now()),
  )
  const all = buildDoubleElim(seeded)

  const { scheduleOf } = buildScheduleMaps(
    all.map((b) => ({
      id: b.key,
      phase: b.phase,
      round: b.round,
      bracketLabel: b.bracketLabel,
      nextMatchId: b.nextMatchKey,
      loserNextMatchId: b.loserNextMatchKey,
    })),
    scheduleConfigOf(tournament),
  )

  const keyToId = new Map<string, number>()
  for (const b of all) {
    const sched = scheduleOf({ id: b.key, phase: b.phase, round: b.round })
    const created = await payload.create({
      req,
      collection: 'tournament-matches',
      data: {
        tournament: tournamentId,
        phase: b.phase,
        bracket_label: b.bracketLabel,
        bracket_side: b.bracketSide,
        round: b.round,
        scheduled_time: sched.time ?? undefined,
        court: sched.court ?? undefined,
        home_team: b.homeTeamId ?? undefined,
        away_team: b.awayTeamId ?? undefined,
        fairplay_winner: 'none',
        status: 'scheduled',
      },
    })
    keyToId.set(b.key, created.id as number)
  }
  for (const b of all) {
    const data: AnyDoc = {}
    if (b.nextMatchKey && keyToId.has(b.nextMatchKey)) {
      data.next_match = keyToId.get(b.nextMatchKey)
      data.next_slot = b.nextSlot
    }
    if (b.loserNextMatchKey && keyToId.has(b.loserNextMatchKey)) {
      data.loser_next_match = keyToId.get(b.loserNextMatchKey)
      data.loser_next_slot = b.loserNextSlot
    }
    if (b.homeSourceKey && keyToId.has(b.homeSourceKey)) data.home_source_match = keyToId.get(b.homeSourceKey)
    if (b.awaySourceKey && keyToId.has(b.awaySourceKey)) data.away_source_match = keyToId.get(b.awaySourceKey)
    if (Object.keys(data).length > 0) {
      await payload.update({ req, collection: 'tournament-matches', id: keyToId.get(b.key)!, data })
    }
  }

  await payload.update({ req, collection: 'tournaments', id: tournamentId, data: { status: 'live' } })
  return { matches: all.length }
}

/**
 * Swiss system: generate the NEXT round by pairing teams on their current score
 * (no elimination). Repeatable — each call creates one round, up to swiss_rounds.
 * Swiss matches are modelled as group-phase matches in a single pool 'A', so the
 * existing standings compute the live ranking (byes are a win for pairing; the
 * displayed standings ignore them, so an even field is recommended).
 */
export async function generateSwissRound(payload: Payload, tournamentId: Id, req?: TxReq) {
  const tournament = await loadTournament(payload, tournamentId, req)
  if (tournament.format !== 'swiss') {
    throw new TournamentError('PRECONDITION_FAILED', 'Ce tournoi n’est pas en système suisse.')
  }
  const totalRounds = typeof tournament.swiss_rounds === 'number' ? tournament.swiss_rounds : 5
  const teamDocs = await confirmedTeams(payload, tournamentId, req)
  if (teamDocs.length < 2) {
    throw new TournamentError('PRECONDITION_FAILED', 'Au moins 2 équipes confirmées sont nécessaires.')
  }

  const existing = await payload.find({
    req,
    collection: 'tournament-matches',
    where: { and: [{ tournament: { equals: tournamentId } }, { phase: { equals: 'group' } }] },
    limit: 5000,
    depth: 0,
  })
  const docs = existing.docs as AnyDoc[]
  const currentRound = docs.length ? Math.max(...docs.map((m) => m.round ?? 0)) : 0
  if (currentRound >= totalRounds) {
    throw new TournamentError('PRECONDITION_FAILED', 'Toutes les rondes ont déjà été générées.')
  }
  if (currentRound > 0) {
    const pending = docs.filter((m) => (m.round ?? 0) === currentRound && m.away_team != null && m.status !== 'finished')
    if (pending.length > 0) {
      throw new TournamentError('PRECONDITION_FAILED', 'Terminez la ronde en cours avant de générer la suivante.')
    }
  }

  const played: SwissMatchResult[] = docs.map((m) => ({
    homeTeamId: idOf(m.home_team),
    awayTeamId: m.away_team != null ? idOf(m.away_team) : null,
    scoreHome: m.score_home ?? null,
    scoreAway: m.score_away ?? null,
  }))
  const teams: TeamRef[] = teamDocs.map((t) => ({ id: t.id as Id, name: String(t.name) }))
  const pairings = pairSwissRound(teams, played, getSportProfile(tournament.sport).scoring, makeRng(Date.now() + currentRound))
  const nextRound = currentRound + 1

  // First round: put every team in one pool so the standings render, go live.
  if (currentRound === 0) {
    for (const t of teamDocs) {
      await payload.update({ req, collection: 'tournament-teams', id: t.id as number, data: { group_label: 'A' } })
    }
  }

  const courts = tournament.multi_court ? Math.max(1, tournament.num_courts ?? 1) : 1
  let court = 1
  for (const p of pairings) {
    if (p.away == null) {
      // Bye: a finished, opponent-less win.
      await payload.create({
        req,
        collection: 'tournament-matches',
        data: {
          tournament: tournamentId,
          phase: 'group',
          group_label: 'A',
          round: nextRound,
          home_team: p.home,
          fairplay_winner: 'none',
          status: 'finished',
        },
      })
    } else {
      await payload.create({
        req,
        collection: 'tournament-matches',
        data: {
          tournament: tournamentId,
          phase: 'group',
          group_label: 'A',
          round: nextRound,
          court: courts > 1 ? court : undefined,
          home_team: p.home,
          away_team: p.away,
          fairplay_winner: 'none',
          status: 'scheduled',
        },
      })
      court = (court % courts) + 1
    }
  }

  await payload.update({ req, collection: 'tournaments', id: tournamentId, data: { status: 'live' } })
  return { round: nextRound, totalRounds }
}

function idOf(rel: unknown): Id {
  if (rel != null && typeof rel === 'object') return (rel as { id: Id }).id
  return rel as Id
}

// ---------------------------------------------------------------------------
// Dev mode - test helpers (only callable when the tournament has dev_mode on).
// ---------------------------------------------------------------------------

async function requireDevMode(payload: Payload, slugOrId: Id): Promise<AnyDoc> {
  const t = await resolveTournament(payload, slugOrId)
  if (!t.dev_mode) throw new TournamentError('PRECONDITION_FAILED', 'Mode développeur désactivé')
  return t
}

const FAKE_TEAM_NAMES = [
  'Los Galácticos', 'FC Dynamite', 'Real Sporting', 'Atlético Bruxelles', 'Futsal Kings',
  'Les Lynx', 'CD Esperanza', 'Panthers FS', 'Olympique Midi', 'Racing Étoile',
  'Inter Quartier', 'AS Tonnerre', 'Deportivo Sol', 'Les Aigles', 'FC Cobra',
  'Union Futsal', 'Samba Boys', 'Titans FS', 'Rojos United', 'Vélodrome FC',
  'Les Faucons', 'Sporting Norte', 'CD Relámpago', 'Phoenix Futsal', 'Lobos FS',
  'Toros Bravos', 'Gladiators FS', 'Estrella Roja', 'Les Loups', 'Bantous FC',
]
const FAKE_FIRST = ['Diego', 'Karim', 'Bryan', 'Mehdi', 'Luca', 'Samuel', 'Yanis', 'Tom', 'Hugo', 'Rayan']
const FAKE_LAST = ['Garcia', 'Diallo', 'Lopez', 'Mertens', 'Nguyen', 'Rossi', 'Dubois', 'Ben Ali', 'Costa', 'Marchand']

/** Seed confirmed+paid teams with realistic generated data (up to num_groups × group_size). */
export async function devSeedTeams(payload: Payload, slugOrId: Id) {
  const t = await requireDevMode(payload, slugOrId)
  const target = (t.num_groups ?? 4) * (t.group_size ?? 4)
  const existing = await payload.find({
    collection: 'tournament-teams',
    where: { tournament: { equals: t.id } },
    limit: 1000,
    depth: 0,
  })
  const have = existing.docs.length
  const usedNames = new Set<string>(existing.docs.map((d) => (d as { name?: string }).name ?? ''))
  let created = 0
  for (let i = have; i < target; i++) {
    let name = FAKE_TEAM_NAMES[i % FAKE_TEAM_NAMES.length]
    if (usedNames.has(name)) name = `${name} ${Math.floor(i / FAKE_TEAM_NAMES.length) + 2}`
    usedNames.add(name)
    const first = FAKE_FIRST[Math.floor(Math.random() * FAKE_FIRST.length)]
    const last = FAKE_LAST[Math.floor(Math.random() * FAKE_LAST.length)]
    const phone = `+324${Math.floor(10000000 + Math.random() * 89999999)}`
    await payload.create({
      collection: 'tournament-teams',
      overrideAccess: true,
      data: {
        tournament: t.id,
        name,
        representative_email: `${first}.${last}@example.com`.toLowerCase().replace(/\s/g, ''),
        representative_phone: phone,
        registration_status: 'confirmed',
        payment_status: 'paid',
      },
    })
    created++
  }
  return { created, total: target }
}

function randomScore(): number {
  return Math.floor(Math.random() * 7)
}

/** Fill matches with random scores (+ fair-play, + penalties on knockout draws). */
export async function devRandomScores(
  payload: Payload,
  slugOrId: Id,
  phases: ('group' | 'knockout' | 'classification')[],
) {
  const t = await requireDevMode(payload, slugOrId)
  const res = await payload.find({
    collection: 'tournament-matches',
    where: { tournament: { equals: t.id } },
    limit: 2000,
    depth: 0,
  })
  const matches = (res.docs as AnyDoc[])
    .filter((m) => phases.includes(m.phase))
    .sort((a, b) => (a.round ?? 0) - (b.round ?? 0))

  let scored = 0
  for (const snapshot of matches) {
    // Re-fetch to pick up teams filled by bracket propagation.
    const m = await payload.findByID({ collection: 'tournament-matches', id: snapshot.id, depth: 0 })
    if (!idOf(m.home_team) || !idOf(m.away_team)) continue

    const sh = randomScore()
    const sa = randomScore()
    const data: AnyDoc = {
      score_home: sh,
      score_away: sa,
      fairplay_winner: ['home', 'away', 'none'][Math.floor(Math.random() * 3)],
    }
    if (m.phase !== 'group' && sh === sa) {
      const ph = Math.floor(Math.random() * 4) + 3
      let pa = Math.floor(Math.random() * 4) + 3
      if (ph === pa) pa = ph + 1
      data.penalty_home = ph
      data.penalty_away = pa
    }
    await payload.update({ collection: 'tournament-matches', id: m.id, data })
    scored++
  }
  return { scored }
}

/** Full simulation: seed → draw → schedule → random group scores → knockout → random scores. */
export async function devSimulate(payload: Payload, slugOrId: Id) {
  const t = await requireDevMode(payload, slugOrId)
  const steps: string[] = []

  const confirmed = await confirmedTeams(payload, t.id)
  if (confirmed.length < (t.num_groups ?? 4) * MIN_GROUP_SIZE) {
    await devSeedTeams(payload, t.id)
    steps.push('seed')
  }

  const groupMatches = await groupPhaseMatches(payload, t.id)
  if (groupMatches.length === 0) {
    await runDraw(payload, t.id)
    await generateSchedule(payload, t.id)
    steps.push('draw+schedule')
  }

  await devRandomScores(payload, t.id, ['group'])
  steps.push('group-scores')

  const finals = await payload.find({
    collection: 'tournament-matches',
    where: {
      and: [
        { tournament: { equals: t.id } },
        { or: [{ phase: { equals: 'knockout' } }, { phase: { equals: 'classification' } }] },
      ],
    },
    limit: 1,
    depth: 0,
  })
  if (finals.docs.length === 0) {
    await generateKnockoutPhase(payload, t.id)
    steps.push('knockout')
  }

  await devRandomScores(payload, t.id, ['knockout', 'classification'])
  steps.push('final-scores')

  await payload.update({ collection: 'tournaments', id: t.id, data: { status: 'live' } })
  return { steps }
}

/**
 * Resolve a tournament by id, or by slug when the reference is not a number.
 *
 * Same rule as `requireTournamentManager`. Looking the slug up first let a numeric reference
 * land on another organization's tournament whose slug is that number: the guard checked
 * tournament 2, then the reset or the referee draw acted on the one with slug "2".
 */
async function resolveTournament(payload: Payload, slugOrId: Id): Promise<AnyDoc> {
  if (isNumericRef(slugOrId)) return loadTournament(payload, Number(slugOrId))
  const bySlug = await payload.find({
    collection: 'tournaments',
    where: { slug: { equals: String(slugOrId) } },
    limit: 1,
    depth: 0,
  })
  if (!bySlug.docs[0]) throw new TournamentError('NOT_FOUND', 'Tournoi introuvable')
  return bySlug.docs[0] as AnyDoc
}

/** A reference that is an id rather than a slug: the rule requireTournamentManager uses too. */
export function isNumericRef(ref: Id): boolean {
  const n = Number(ref)
  return Number.isFinite(n) && String(n) === String(ref)
}

/**
 * Reset a tournament: delete all matches, clear group assignments, and set the
 * status back to `registration`. Inscriptions (teams) are kept.
 *
 * Takes the id the route guard checked, never a slug. With `req` (a transaction) the reset
 * is all or nothing.
 */
export async function resetTournament(payload: Payload, tournamentId: Id, req?: TxReq) {
  const tournament = await loadTournament(payload, tournamentId, req)

  const matches = await payload.find({
    collection: 'tournament-matches',
    where: { tournament: { equals: tournament.id } },
    limit: 5000,
    depth: 0,
    req,
  })
  for (const m of matches.docs as AnyDoc[]) {
    await payload.delete({ collection: 'tournament-matches', id: m.id, req })
  }

  const teams = await payload.find({
    collection: 'tournament-teams',
    where: { tournament: { equals: tournament.id } },
    limit: 1000,
    depth: 0,
    req,
  })
  for (const t of teams.docs as AnyDoc[]) {
    if (t.group_label) {
      await payload.update({ collection: 'tournament-teams', id: t.id, data: { group_label: null }, req })
    }
  }

  await payload.update({
    collection: 'tournaments',
    id: tournament.id,
    data: { status: 'registration', fairplay_winner_team: null, draw_revealed: false },
    req,
  })

  return { deletedMatches: matches.docs.length, status: 'registration' }
}

function shuffleInPlace<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

async function loadReferees(payload: Payload, tournament: AnyDoc, req?: TxReq): Promise<AnyDoc[]> {
  const res = await payload.find({
    collection: 'tournament-referees',
    where: refereePoolWhere(tournament.id, tournament.tenant),
    limit: 500,
    depth: 0,
    req,
  })
  return res.docs as AnyDoc[]
}

/**
 * Assign referees so that the same referee is never on two simultaneous matches
 * (matches in the same phase + round play at the same time in the lockstep model).
 */
async function assignRefereesNoClash(payload: Payload, matches: AnyDoc[], referees: AnyDoc[], req?: TxReq) {
  if (referees.length === 0) return 0
  const slots = new Map<string, AnyDoc[]>()
  for (const m of matches) {
    const key = `${m.phase}:${m.round ?? 'x'}`
    const arr = slots.get(key) ?? []
    arr.push(m)
    slots.set(key, arr)
  }
  let assigned = 0
  for (const group of slots.values()) {
    const pool = shuffleInPlace(referees.slice())
    for (let i = 0; i < group.length; i++) {
      const ref = pool[i % pool.length]
      await payload.update({ collection: 'tournament-matches', id: group[i].id, data: { referee: ref.id }, req })
      assigned++
    }
  }
  return assigned
}

/**
 * Randomly assign a referee to every match (override stays possible per match). Takes the id
 * the route guard checked, never a slug.
 */
export async function assignRefereesRandomly(payload: Payload, tournamentId: Id, req?: TxReq) {
  const tournament = await loadTournament(payload, tournamentId, req)
  // One after the other: inside a transaction both reads share one connection.
  const matchesRes = await payload.find({
    collection: 'tournament-matches',
    where: { tournament: { equals: tournament.id } },
    limit: 2000,
    depth: 0,
    req,
  })
  const referees = await loadReferees(payload, tournament, req)
  if (referees.length === 0) {
    throw new TournamentError('PRECONDITION_FAILED', 'Aucun arbitre à affecter')
  }
  const assigned = await assignRefereesNoClash(payload, matchesRes.docs as AnyDoc[], referees, req)
  return { assigned, referees: referees.length }
}

export interface ScoreInput {
  scoreHome: number
  scoreAway: number
  fairplayWinner?: 'home' | 'away' | 'none'
  penaltyHome?: number | null
  penaltyAway?: number | null
  /** Per-set game scores for set-based sports (padel…). When present, the match
   *  score (score_home/away) is derived from it as the number of sets won. */
  setScores?: { home: number; away: number }[]
}

/**
 * Highest score accepted for a single match. Well above any real result (a 200-point
 * basketball game is already unheard of) while keeping the number small enough that
 * a typo or a hostile payload cannot wreck goal difference across the standings.
 */
const MAX_SCORE = 999

/**
 * A score must be a real, non-negative whole number. `typeof x === 'number'` is not
 * enough: NaN is a number, and the route builds values with `Number(...)`, which
 * turns any junk input into NaN.
 */
function assertScore(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_SCORE) {
    throw new TournamentError('VALIDATION_ERROR', `${label} : score invalide (entier entre 0 et ${MAX_SCORE})`)
  }
  return value
}

async function loadMatch(payload: Payload, matchId: Id, req?: TxReq): Promise<AnyDoc> {
  // disableErrors: only a missing match is NOT_FOUND; a database error stays an error.
  const match = await payload.findByID({ collection: 'tournament-matches', id: matchId as number, depth: 0, req, disableErrors: true })
  if (!match) throw new TournamentError('NOT_FOUND', 'Match introuvable')
  return match as AnyDoc
}

/** Enter (or correct) a match score. Hooks handle bracket propagation + cache. */
export async function enterScore(payload: Payload, matchId: Id, input: ScoreInput, req?: TxReq) {
  assertScore(input.scoreHome, 'Domicile')
  assertScore(input.scoreAway, 'Extérieur')
  for (const [i, s] of (input.setScores ?? []).entries()) {
    assertScore(s.home, `Set ${i + 1} domicile`)
    assertScore(s.away, `Set ${i + 1} extérieur`)
  }
  if (input.penaltyHome != null) assertScore(input.penaltyHome, 'Tirs au but domicile')
  if (input.penaltyAway != null) assertScore(input.penaltyAway, 'Tirs au but extérieur')
  const match = await loadMatch(payload, matchId, req)

  // Set-based sports (padel…): the match score is the number of sets won,
  // derived from the per-set game scores.
  const sets = input.setScores ?? []
  const effective = sets.length ? setsWon(sets) : { home: input.scoreHome, away: input.scoreAway }

  const needsPenalties = match.phase !== 'group' // knockout + classification
  const draw = effective.home === effective.away
  const hasPenalties = typeof input.penaltyHome === 'number' && typeof input.penaltyAway === 'number'
  if (needsPenalties && draw && !sets.length) {
    if (!hasPenalties) {
      throw new TournamentError('VALIDATION_ERROR', 'Match nul : saisissez le score des tirs au but')
    }
    if (input.penaltyHome === input.penaltyAway) {
      throw new TournamentError('VALIDATION_ERROR', 'Les tirs au but ne peuvent pas être à égalité')
    }
  }
  // A set-based knockout match must be decided (someone wins more sets).
  if (needsPenalties && draw && sets.length) {
    throw new TournamentError('VALIDATION_ERROR', 'Le match doit avoir un vainqueur (nombre de sets différent)')
  }

  // A corrected result that changes the winner would swap a team into the next match. That is
  // fine while the next match is unplayed (the hook moves the new winner in), not once it has
  // a score: the same rule as clearing.
  if (needsPenalties && match.status === 'finished') {
    const penaltyWinner =
      draw && !sets.length && hasPenalties ? ((input.penaltyHome as number) > (input.penaltyAway as number) ? 'home' : 'away') : null
    const before = winnerSide(match.score_home, match.score_away, match.penalty_winner)
    const after = winnerSide(effective.home, effective.away, penaltyWinner)
    if (before !== after) refuseIfOnwardPlayed(await onwardMatches(payload, match, req))
  }

  await payload.update({
    collection: 'tournament-matches',
    id: matchId as number,
    data: {
      score_home: effective.home,
      score_away: effective.away,
      set_scores: sets,
      fairplay_winner: input.fairplayWinner ?? 'none',
      penalty_home: needsPenalties && draw && !sets.length ? input.penaltyHome : null,
      penalty_away: needsPenalties && draw && !sets.length ? input.penaltyAway : null,
      penalty_winner: needsPenalties && draw && !sets.length ? undefined : null, // derived in beforeChange
    },
    req,
  })

  return { ok: true }
}

const isScored = (m: AnyDoc) => typeof m.score_home === 'number' || typeof m.score_away === 'number'

type Side = 'home' | 'away'

/** Which side a finals result sends onwards as winner, or null while undecided. */
function winnerSide(home: unknown, away: unknown, penaltyWinner: unknown): Side | null {
  if (typeof home !== 'number' || typeof away !== 'number') return null
  if (home !== away) return home > away ? 'home' : 'away'
  return penaltyWinner === 'home' || penaltyWinner === 'away' ? penaltyWinner : null
}

interface Onward {
  id: Id
  slot: Side
  doc: AnyDoc
}

/**
 * The later matches a finals match feeds (its winner's, and its loser's in double elimination or
 * a 3rd-place match), read now. A link to a match that no longer exists is left out.
 */
async function onwardMatches(payload: Payload, match: AnyDoc, req?: TxReq): Promise<Onward[]> {
  if (match.phase === 'group') return []
  const links = [
    { id: idOf(match.next_match), slot: match.next_slot },
    { id: idOf(match.loser_next_match), slot: match.loser_next_slot },
  ].filter((l): l is { id: Id; slot: Side } => l.id != null && (l.slot === 'home' || l.slot === 'away'))
  // One after the other: inside a transaction both reads share one connection. disableErrors,
  // not try/catch: a thrown findByID rolls back the caller's transaction even once caught.
  const found: Onward[] = []
  for (const l of links) {
    const doc = await payload.findByID({ collection: 'tournament-matches', id: l.id as number, depth: 0, req, disableErrors: true })
    if (doc) found.push({ ...l, doc: doc as AnyDoc })
  }
  return found
}

function refuseIfOnwardPlayed(onward: Onward[]) {
  if (onward.some((o) => isScored(o.doc))) {
    throw new TournamentError('NEXT_MATCH_PLAYED', 'Le match suivant a déjà un score : effacez-le d’abord.')
  }
}

/**
 * Clear a match score (un-save it): back to scheduled, no score / fair-play / penalties.
 *
 * A finals result sent its winner (and, in double elimination or a 3rd-place match, its loser)
 * into later matches. Those teams are taken back out, otherwise a team stays qualified on a
 * result that no longer exists. If a later match already has a score, the clear is refused:
 * undoing it silently would rewrite a match that was really played.
 */
export async function clearScore(payload: Payload, matchId: Id, req?: TxReq) {
  const match = await loadMatch(payload, matchId, req)
  const onward = await onwardMatches(payload, match, req)
  refuseIfOnwardPlayed(onward)

  // The result first: once it is gone the propagation hook has nothing to send onwards, so a
  // failure after this line leaves at worst a team waiting in a slot, never a result without it.
  await payload.update({
    collection: 'tournament-matches',
    id: matchId as number,
    data: {
      score_home: null,
      score_away: null,
      set_scores: [],
      fairplay_winner: 'none',
      penalty_home: null,
      penalty_away: null,
      penalty_winner: null,
      status: 'scheduled',
    },
    req,
  })

  // Only take back a team this match put there: a slot an organiser changed by hand stays.
  const ownTeams = new Set([idOf(match.home_team), idOf(match.away_team)].filter((v) => v != null).map(String))
  for (const o of onward) {
    const field = o.slot === 'home' ? 'home_team' : 'away_team'
    const current = idOf(o.doc[field])
    if (current != null && ownTeams.has(String(current))) {
      await payload.update({ collection: 'tournament-matches', id: o.id as number, data: { [field]: null }, req })
    }
  }
  return { ok: true }
}
