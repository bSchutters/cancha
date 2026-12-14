import { revalidateTag } from 'next/cache'
import type { CollectionAfterChangeHook, CollectionAfterDeleteHook, PayloadRequest } from 'payload'

/** Where a tournament transaction (db-lock.ts) collects the tags to purge again after its commit. */
export const TAGS_AFTER_COMMIT = 'revalidateAfterCommit'

export function revalidateTags(tags: Iterable<string>) {
  for (const tag of tags) {
    // Next 16 requires a cache-life profile; 'max' purges the tag (the recommended
    // replacement for the legacy single-arg revalidateTag).
    revalidateTag(tag, 'max')
  }
}

/**
 * Purge now, and, inside a tournament transaction, once more after its commit: a page rendered
 * while the transaction was still open read the old data and cached it.
 */
function purge(tags: string[], req: PayloadRequest | undefined) {
  revalidateTags(tags)
  const later = req?.context?.[TAGS_AFTER_COMMIT]
  if (later instanceof Set) for (const tag of tags) later.add(tag)
}

export function revalidateAfterChange(tags: string[]): CollectionAfterChangeHook {
  return ({ doc, req }) => {
    purge(tags, req)
    return doc
  }
}

export function revalidateAfterDelete(tags: string[]): CollectionAfterDeleteHook {
  return ({ doc, req }) => {
    purge(tags, req)
    return doc
  }
}

// Dynamic variants: build the tags from the changed/deleted doc (e.g. per-slug tags).
export function revalidateAfterChangeDynamic(
  buildTags: (doc: Record<string, unknown>) => string[],
): CollectionAfterChangeHook {
  return ({ doc, req }) => {
    purge(buildTags(doc), req)
    return doc
  }
}

export function revalidateAfterDeleteDynamic(
  buildTags: (doc: Record<string, unknown>) => string[],
): CollectionAfterDeleteHook {
  return ({ doc, req }) => {
    purge(buildTags(doc), req)
    return doc
  }
}
