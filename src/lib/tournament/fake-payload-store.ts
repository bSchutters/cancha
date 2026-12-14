// Test helper (no runtime use): an in-memory stand-in for the Payload Local API, enough for the
// orchestrator: find / findByID / count / create / update / delete on plain collections, a
// `where` matcher (and, or, equals, not_equals, in, exists), and a log of every call with its
// `req`, so a test can check that a whole action ran inside one transaction. It runs no hooks
// and models no SQL: what only Postgres can prove stays for an e2e on a real database.
import type { Payload } from 'payload'
import { fakeTxDb } from './fake-tx-payload'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Doc = Record<string, any>
type Where = Doc

const idOf = (v: unknown) => (v != null && typeof v === 'object' ? (v as Doc).id : v)

function matches(doc: Doc, where: Where | undefined): boolean {
  if (!where) return true
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'and') return (cond as Where[]).every((w) => matches(doc, w))
    if (key === 'or') return (cond as Where[]).some((w) => matches(doc, w))
    const value = idOf(doc[key])
    return Object.entries(cond as Doc).every(([op, expected]) => {
      if (op === 'equals') return String(value) === String(expected)
      if (op === 'not_equals') return String(value) !== String(expected)
      if (op === 'in') return (expected as unknown[]).map(String).includes(String(value))
      if (op === 'exists') return expected ? value != null : value == null
      throw new Error(`fake where: unsupported operator ${op}`)
    })
  })
}

export interface Call {
  op: string
  collection: string
  req: unknown
}

export function fakeStore(seed: Record<string, Doc[]>, opts: { failOnWrite?: number } = {}) {
  const { db, events } = fakeTxDb()
  const data = new Map<string, Doc[]>(Object.entries(seed).map(([k, v]) => [k, v.map((d) => ({ ...d }))]))
  const calls: Call[] = []
  let nextId = 10_000
  let writes = 0
  const rows = (collection: string) => {
    if (!data.has(collection)) data.set(collection, [])
    return data.get(collection)!
  }
  const write = (op: string, collection: string, req: unknown) => {
    calls.push({ op, collection, req })
    if (opts.failOnWrite === ++writes) throw new Error('database went away')
  }

  const payload = {
    db,
    find: async ({ collection, where, limit, req }: { collection: string; where?: Where; limit?: number; req?: unknown }) => {
      calls.push({ op: 'find', collection, req })
      const docs = rows(collection).filter((d) => matches(d, where)).slice(0, limit ?? 10)
      return { docs: docs.map((d) => ({ ...d })), totalDocs: docs.length }
    },
    findByID: async ({ collection, id, req, disableErrors }: { collection: string; id: unknown; req?: unknown; disableErrors?: boolean }) => {
      calls.push({ op: 'findByID', collection, req })
      const doc = rows(collection).find((d) => String(d.id) === String(id))
      if (doc) return { ...doc }
      if (disableErrors) return null
      throw new Error('not found')
    },
    count: async ({ collection, where, req }: { collection: string; where?: Where; req?: unknown }) => {
      calls.push({ op: 'count', collection, req })
      return { totalDocs: rows(collection).filter((d) => matches(d, where)).length }
    },
    create: async ({ collection, data: input, req }: { collection: string; data: Doc; req?: unknown }) => {
      write('create', collection, req)
      const doc = { id: ++nextId, ...input }
      rows(collection).push(doc)
      return { ...doc }
    },
    update: async ({ collection, id, where, data: patch, req }: { collection: string; id?: unknown; where?: Where; data: Doc; req?: unknown }) => {
      write('update', collection, req)
      const targets = id != null ? rows(collection).filter((d) => String(d.id) === String(id)) : rows(collection).filter((d) => matches(d, where))
      for (const t of targets) Object.assign(t, patch)
      return id != null ? { ...targets[0] } : { docs: targets.map((t) => ({ ...t })) }
    },
    delete: async ({ collection, id, where, req }: { collection: string; id?: unknown; where?: Where; req?: unknown }) => {
      write('delete', collection, req)
      const keep = rows(collection).filter((d) => (id != null ? String(d.id) !== String(id) : !matches(d, where)))
      data.set(collection, keep)
      return {}
    },
  } as unknown as Payload

  return { payload, events, calls, rows }
}

/** True when every call of the log carried this transaction. */
export const allIn = (calls: Call[], transactionID: string) =>
  calls.length > 0 && calls.every((c) => (c.req as Doc | undefined)?.transactionID === transactionID)
