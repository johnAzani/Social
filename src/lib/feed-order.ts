/**
 * Apply a ranked-feed refresh without moving posts a reader already has on
 * screen. Fresh data updates matching rows in place; rows that fall outside a
 * refreshed ranking window stay put for this viewing session, and newly
 * discovered rows are appended rather than pushed into the reader's viewport.
 *
 * An empty current list is a new feed session, so the server's initial ranking
 * is adopted as-is. Navigating away and back can therefore pick up a new rank.
 */
export function mergeFeedRefreshInVisibleOrder<T extends { id: string }>(
  current: readonly T[],
  incoming: readonly T[]
): T[] {
  if (current.length === 0) return [...incoming];

  const incomingById = new Map<string, T>();
  for (const post of incoming) incomingById.set(post.id, post);
  const currentIds = new Set(current.map((post) => post.id));
  const merged = current.map((post) => incomingById.get(post.id) ?? post);

  for (const post of incoming) {
    if (!currentIds.has(post.id)) {
      merged.push(post);
      currentIds.add(post.id);
    }
  }

  return merged;
}
