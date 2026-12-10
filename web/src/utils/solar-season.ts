export interface SeasonLike {
  id: number
  name?: string
  eventIds?: number[]
}

export interface EventLike {
  id: number
}

/**
 * 日历列表按季度过滤，但服务端可能先下发新节令、后补对应季度：
 * 例如 406 冬至属于 2027 第一季度，季度列表却还停在 2026 第四季度，
 * 这类“不属于任何季度”的节令会被过滤掉，日历看起来就停在上一期节令。
 * 因此未归属任何季度的节令始终保留，已归属的才按当前季度过滤。
 */
export function visibleEvents<T extends EventLike>(
  events: T[] = [],
  season: SeasonLike | null | undefined = null,
  seasons: SeasonLike[] = [],
): T[] {
  if (!season || !Array.isArray(season.eventIds) || season.eventIds.length === 0)
    return events
  const covered = new Set<number>()
  for (const entry of seasons || []) {
    for (const id of entry?.eventIds || [])
      covered.add(Number(id))
  }
  const selected = new Set(season.eventIds.map(Number))
  return events.filter(event => selected.has(Number(event.id)) || !covered.has(Number(event.id)))
}
