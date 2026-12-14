import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { seedUser, seedGroupsKoTournament, finishAllGroupMatches, waitForSchema, withDb, ADMIN } from './db'
import { login } from './helpers'

// The same action sent several times at once (a double click, two organisers, a script) must
// leave the tournament as one run would: the per-tournament Postgres lock and the transactions
// are what this proves, against a real database.

test.beforeAll(async () => {
  await waitForSchema()
  await seedUser(ADMIN.email, ADMIN.password, 'admin')
})

async function cookieOf(page: Page) {
  return (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ')
}

/** Send the same POST `times` times at once; return the statuses. */
async function burst(request: APIRequestContext, url: string, cookie: string, times = 4) {
  const res = await Promise.all(Array.from({ length: times }, () => request.post(url, { headers: { cookie } })))
  return res.map((r) => r.status())
}

const rows = (slug: string, sql: string) =>
  withDb(async (c) => (await c.query(sql.replace('$T', `(select id from tournaments where slug = $1)`), [slug])).rows)

test.describe('simultaneous organiser actions', () => {
  test('four draws, schedules and finals at once leave one consistent tournament', async ({ page, request }) => {
    const slug = await seedGroupsKoTournament('e2e-burst')
    const reference = await seedGroupsKoTournament('e2e-burst-ref')
    await login(page)
    const cookie = await cookieOf(page)

    // Draw: every team in exactly one pool, four per pool.
    const draws = await burst(request, `/api/tournament/${slug}/draw`, cookie)
    expect(draws.some((s) => s === 200), `draw statuses ${draws}`).toBe(true)
    expect(draws.every((s) => s === 200 || s === 409), `draw statuses ${draws}`).toBe(true)
    const pools = await rows(slug, `select group_label, count(*)::int as n from tournament_teams where tournament_id = $T group by group_label order by group_label`)
    expect(pools).toEqual([
      { group_label: 'A', n: 4 },
      { group_label: 'B', n: 4 },
    ])

    // Schedule: one round robin per pool, no pairing twice (6 matches per pool of 4).
    const schedules = await burst(request, `/api/tournament/${slug}/generate-schedule`, cookie)
    expect(schedules.some((s) => s === 200), `schedule statuses ${schedules}`).toBe(true)
    expect(schedules.every((s) => s === 200 || s === 409), `schedule statuses ${schedules}`).toBe(true)
    const group = await rows(slug, `select least(home_team_id, away_team_id) as a, greatest(home_team_id, away_team_id) as b from tournament_matches where tournament_id = $T and phase = 'group'`)
    expect(group).toHaveLength(12)
    expect(new Set(group.map((m) => `${m.a}-${m.b}`)).size).toBe(12)

    // Finals: the same bracket as one sequential run on an identical tournament.
    await finishAllGroupMatches(slug)
    const finals = await burst(request, `/api/tournament/${slug}/generate-knockout`, cookie)
    expect(finals.some((s) => s === 200), `finals statuses ${finals}`).toBe(true)

    for (const path of ['draw', 'generate-schedule']) {
      expect((await request.post(`/api/tournament/${reference}/${path}`, { headers: { cookie } })).status()).toBe(200)
    }
    await finishAllGroupMatches(reference)
    expect((await request.post(`/api/tournament/${reference}/generate-knockout`, { headers: { cookie } })).status()).toBe(200)
    const shape = (s: string) => rows(s, `select phase, count(*)::int as n from tournament_matches where tournament_id = $T and phase <> 'group' group by phase order by phase`)
    const expected = await shape(reference)
    expect(expected.length).toBeGreaterThan(0)
    expect(await shape(slug)).toEqual(expected)
  })

  test('registrations racing for the last places never overfill the tournament', async ({ request }) => {
    const slug = await seedGroupsKoTournament('e2e-race')
    // Capacity 2 pools × 4 = 8; open registration with 6 teams in, so 2 places are left.
    await withDb(async (c) => {
      await c.query(`update tournaments set status = 'registration' where slug = $1`, [slug])
      await c.query(
        `delete from tournament_teams where id in (select id from tournament_teams where tournament_id = (select id from tournaments where slug = $1) order by id desc limit 2)`,
        [slug],
      )
    })
    const res = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        request.post(`/api/tournament/${slug}/register`, {
          // One client address each, so the per-client rate limit is not what refuses them.
          headers: { 'x-forwarded-for': `198.51.100.${i + 10}` },
          data: { teamName: `Course ${i}`, email: `race${i}@e2e.test`, phone: '0470000000' },
        }),
      ),
    )
    const statuses = res.map((r) => r.status())
    const counts = await rows(slug, `select registration_status as s, count(*)::int as n from tournament_teams where tournament_id = $T group by registration_status`)
    const n = (s: string) => counts.find((r) => r.s === s)?.n ?? 0
    const seen = `statuses ${statuses}, rows ${JSON.stringify(counts)}`
    // The 6 seeded teams are confirmed; exactly 2 racers get the 2 places left.
    expect(n('confirmed'), seen).toBe(6)
    expect(n('pending'), seen).toBe(2)
    // Every other racer is on the waitlist or was told registration closed; none is lost.
    expect(n('pending') + n('waitlist') + statuses.filter((s) => s === 409).length, seen).toBe(6)
  })
})
