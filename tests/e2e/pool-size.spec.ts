import crypto from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'
import { seedUser, seedGroupsKoTournament, waitForSchema, withDb, ADMIN } from './db'
import { login } from './helpers'

// A pool of 2 is one match a team: formats with pools refuse it, in the config and at the draw.

test.beforeAll(async () => {
  await waitForSchema()
  await seedUser(ADMIN.email, ADMIN.password, 'admin')
})

async function seedManager() {
  const email = 'pools@e2e.test'
  const password = 'E2eTest!2026'
  const uid = await seedUser(email, password, 'manager')
  await withDb(async (c) => {
    const o = await c.query(
      `insert into organizations (name, slug) values ('Club Pools','e2e-pools-club')
       on conflict (slug) do update set name = excluded.name returning id`,
    )
    await c.query(`delete from users_tenants where _parent_id = $1`, [uid])
    await c.query(`insert into users_tenants (_order, _parent_id, id, tenant_id) values (1, $1, $2, $3)`, [
      uid,
      crypto.randomBytes(12).toString('hex'),
      o.rows[0].id,
    ])
  })
  return { email, password }
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/fr/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(password)
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/manage/, { timeout: 15_000 })
}

const create = (page: Page, data: Record<string, unknown>) =>
  page.evaluate(async (body) => {
    const r = await fetch('/api/tournaments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    })
    return { status: r.status, body: await r.text() }
  }, data)

test.describe('pools of at least 3', () => {
  test('the server refuses 2 teams a pool for pool formats, not for elimination', async ({ page }) => {
    const m = await seedManager()
    await signIn(page, m.email, m.password)
    const base = { name: 'Pools', status: 'registration', sport: 'futsal', num_groups: 2, qualifiers_per_group: 1 }

    const pools = await create(page, { ...base, slug: `e2e-p2-${Date.now()}`, format: 'groups_ko', group_size: 2 })
    expect(pools.status, pools.body.slice(0, 300)).toBe(400)
    const fieldError = JSON.parse(pools.body).errors?.[0]?.data?.errors?.[0]
    expect(fieldError).toMatchObject({ path: 'group_size', message: 'Une poule doit compter au moins 3 équipes.' })

    // Same refusal in the organiser's backoffice language.
    const nl = await create(page, { ...base, slug: `e2e-p2nl-${Date.now()}`, format: 'league', group_size: 2, manage_locale: 'nl' })
    expect(JSON.parse(nl.body).errors?.[0]?.data?.errors?.[0]?.message).toBe('Een poule moet minstens 3 teams tellen.')

    const elim = await create(page, { ...base, slug: `e2e-e2-${Date.now()}`, format: 'single_elim', group_size: 2 })
    expect(elim.status, elim.body.slice(0, 300)).toBeLessThan(300)
  })

  test('a tournament saved with pools of 2 before the rule can still be saved', async ({ page }) => {
    const slug = await seedGroupsKoTournament('e2e-legacy2')
    await withDb((c) => c.query(`update tournaments set group_size = 2, num_groups = 4 where slug = $1`, [slug]))
    const id = await withDb(async (c) => (await c.query(`select id from tournaments where slug = $1`, [slug])).rows[0].id)
    await login(page)
    const res = await page.evaluate(async (tid) => {
      const r = await fetch(`/api/tournaments/${tid}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name: 'Legacy renamed' }),
      })
      return { status: r.status, body: await r.text() }
    }, id)
    expect(res.status, res.body.slice(0, 300)).toBe(200)
  })

  test('a draw that would make a pool of 2 is refused, with a proposal, and draws nothing', async ({ page }) => {
    const slug = await seedGroupsKoTournament('e2e-pool2')
    // 8 teams in 3 pools would give 3 + 3 + 2.
    await withDb((c) => c.query(`update tournaments set num_groups = 3 where slug = $1`, [slug]))
    await login(page)
    await page.goto(`/fr/manage/${slug}`)
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/draw') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Tirage des poules' }).click(),
    ])
    expect(res.status()).toBe(409)
    await expect(page.getByText('8 équipes ne remplissent pas 3 poules d’au moins 3. Passez à 2 poule(s) au plus')).toBeVisible()
    const drawn = await withDb(
      async (c) =>
        (
          await c.query(
            `select count(*)::int as n from tournament_teams t join tournaments x on x.id = t.tournament_id
             where x.slug = $1 and t.group_label is not null`,
            [slug],
          )
        ).rows[0].n,
    )
    expect(drawn).toBe(0)
  })

  const cases = [
    { label: 'Français', lang: 'fr', clientNav: true },
    { label: 'Nederlands', lang: 'nl', clientNav: false },
  ] as const
  for (const { label, lang, clientNav } of cases) {
    test(`saving the form with the backoffice in ${label} lands there, with no console error`, async ({ page }) => {
      const m = await seedManager()
      await signIn(page, m.email, m.password)
      const errors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text())
      })
      await page.goto('/fr/manage/new')
      await page.locator('input[required]').first().fill(`Langue ${lang} ${Date.now()}`)
      const languages = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Langues' }) })
      await languages.getByRole('combobox').first().click()
      await page.getByRole('option', { name: label }).click()
      // A marker on window survives a client navigation, not a full page load.
      await page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true))
      await page.getByRole('button', { name: 'Créer le tournoi' }).click()
      await expect(page).toHaveURL(new RegExp(`/${lang}/manage/[^/?#]+$`), { timeout: 20_000 })
      await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${lang}`))
      expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept ?? false)).toBe(clientNav)
      expect(errors.filter((e) => !e.includes('Failed to load resource')), errors.join('\n')).toEqual([])
    })
  }
})
