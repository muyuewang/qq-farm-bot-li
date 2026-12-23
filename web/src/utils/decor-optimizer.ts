/**
 * 牧场装扮 · 闪耀动物光环搭配估算。
 *
 * 服务端只会回包「当前已放置」的真实光环加成（后端 buffs.percent）；候选组合
 * 在未放置前服务端不下发，这里按当前在线样本反推的边际系数做本地估算排序：
 * 黄金 0.576% / 千点，紫晶、蓝晶、白晶、黑晶 0.754% / 千点（后三者为参考值）。
 * 排序仅用于挑选方向，最终光环以放置后服务端回包为准。
 */

export interface DecorAuraColor {
  colorId: number
  key: string
  name: string
  attr: string
  /** 每千点成色值对应的估算加成 % */
  coef: number
}

export const DECOR_AURA_COLORS: DecorAuraColor[] = [
  { colorId: 1, key: 'gold', name: '黄金', attr: '金币加成', coef: 0.576 },
  { colorId: 2, key: 'purple', name: '紫晶', attr: '牧场经验', coef: 0.754 },
  { colorId: 3, key: 'blue', name: '蓝晶', attr: '生长时间缩减', coef: 0.754 },
  { colorId: 4, key: 'white', name: '白晶', attr: '产物数量', coef: 0.754 },
  { colorId: 5, key: 'black', name: '黑晶', attr: '变异概率', coef: 0.754 },
]

export interface DecorOptimizerEntry {
  uid?: number | null
  itemId?: number
  slot?: number | null
  name: string
  colorId: number
  tierName?: string
  score: number
  placed?: boolean
}

export interface DecorWeightPreset {
  name: string
  weights: Record<string, number>
}

export const DECOR_WEIGHT_PRESETS: DecorWeightPreset[] = [
  { name: '均衡', weights: { gold: 1, purple: 1, blue: 1, white: 1, black: 0 } },
  { name: '金币优先', weights: { gold: 3, purple: 0.5, blue: 0.5, white: 0.5, black: 0 } },
  { name: '经验冲级', weights: { gold: 0.3, purple: 3, blue: 1, white: 1, black: 0 } },
  { name: '产量效率', weights: { gold: 0.5, purple: 0.5, blue: 2, white: 3, black: 0 } },
  { name: '全属性', weights: { gold: 1, purple: 1, blue: 1, white: 1, black: 1 } },
]

export function decorAuraColor(colorId: number): DecorAuraColor | undefined {
  return DECOR_AURA_COLORS.find(c => Number(c.colorId) === Number(colorId))
}

function emptyBucket(): Record<string, number> {
  return Object.fromEntries(DECOR_AURA_COLORS.map(c => [c.key, 0]))
}

export interface DecorComboEvaluation {
  combo: DecorOptimizerEntry[]
  pct: Record<string, number>
  score: number
  sum: Record<string, number>
  count: Record<string, number>
}

/** 评估一个组合在给定权重下的估算加成与综合分。 */
export function evaluateDecorCombo(
  combo: DecorOptimizerEntry[],
  weights: Record<string, number>,
  flatMode = false,
): Omit<DecorComboEvaluation, 'combo'> {
  const sum = emptyBucket()
  const count = emptyBucket()
  combo.forEach((entry) => {
    const meta = decorAuraColor(entry.colorId)
    if (!meta)
      return
    const score = Number(entry.score) || 0
    sum[meta.key] = (sum[meta.key] || 0) + score
    count[meta.key] = (count[meta.key] || 0) + 1
  })
  const pct: Record<string, number> = {}
  DECOR_AURA_COLORS.forEach((color) => {
    const bucketCount = count[color.key] || 0
    const bucketSum = sum[color.key] || 0
    pct[color.key] = flatMode
      ? bucketCount * color.coef
      : (bucketSum / 1000) * color.coef
  })
  const total = DECOR_AURA_COLORS.reduce(
    (acc, color) => acc + (pct[color.key] || 0) * (Number(weights[color.key]) || 0),
    0,
  )
  return { pct, score: total, sum, count }
}

function combinations<T>(pool: T[], size: number): T[][] {
  const result: T[][] = []
  const pick: T[] = []
  const walk = (start: number) => {
    if (pick.length === size) {
      result.push([...pick])
      return
    }
    for (let i = start; i < pool.length; i += 1) {
      const item = pool[i]
      if (item === undefined)
        continue
      pick.push(item)
      walk(i + 1)
      pick.pop()
    }
  }
  walk(0)
  return result
}

export interface DecorRankOptions {
  flatMode?: boolean
  /** 装扮位数量，默认 3 */
  limit?: number
  /** 最多返回前几名，默认 3 */
  topN?: number
}

function validEntry(entry: DecorOptimizerEntry): boolean {
  return Boolean(entry) && Boolean(decorAuraColor(entry.colorId)) && Number(entry.score) >= 0
}

/** 枚举持有动物的全部组合，按综合分降序返回前 topN。 */
export function rankDecorCombos(
  entries: DecorOptimizerEntry[],
  weights: Record<string, number>,
  options: DecorRankOptions = {},
): DecorComboEvaluation[] {
  const { flatMode = false, limit = 3, topN = 3 } = options
  const pool = entries.filter(validEntry)
  const size = Math.min(Math.max(1, limit), pool.length)
  if (pool.length === 0 || size === 0)
    return []
  const scored = combinations(pool, size).map(combo => ({
    combo,
    ...evaluateDecorCombo(combo, weights, flatMode),
  }))
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, topN)
}

/** 当前已放置组合在全量排序中的名次（1 起）与组合总数；找不到返回 null。 */
export function currentDecorRank(
  placed: DecorOptimizerEntry[],
  pool: DecorOptimizerEntry[],
  weights: Record<string, number>,
  options: DecorRankOptions = {},
): { rank: number, total: number } | null {
  const { flatMode = false, limit = 3 } = options
  const placedValid = placed.filter(validEntry)
  if (placedValid.length === 0)
    return null
  const poolValid = pool.filter(validEntry)
  const size = Math.min(Math.max(1, limit), poolValid.length)
  const scored = combinations(poolValid, size).map(combo => ({
    combo,
    ...evaluateDecorCombo(combo, weights, flatMode),
  }))
  scored.sort((a, b) => b.score - a.score)
  const currentSig = placedValid.map(e => Number(e.uid) || e.itemId || `${e.name}#${e.colorId}#${e.score}`).join('|')
  const idx = scored.findIndex(row => row.combo
    .map(e => Number(e.uid) || e.itemId || `${e.name}#${e.colorId}#${e.score}`)
    .join('|') === currentSig)
  return idx >= 0 ? { rank: idx + 1, total: scored.length } : null
}

/** 条目展示标签：名·色·成色档(成色值)。 */
export function decorEntryLabel(entry: DecorOptimizerEntry): string {
  const meta = decorAuraColor(entry.colorId)
  const colorName = meta?.name || '未知'
  const tier = entry.tierName || ''
  const tierPart = tier ? `·${tier}` : ''
  return `${entry.name}·${colorName}${tierPart}(${Number(entry.score) || 0})`
}

export function formatDecorPct(value: number): string {
  const pct = Number(value) || 0
  return pct > 0 ? `+${pct.toFixed(2)}%` : '0%'
}

export function formatDecorScore(value: number): string {
  return (Number(value) || 0).toFixed(2)
}

/** 条目身份：优先物品 uid，缺省时回退 物品/颜色/成色 组合键。 */
export function decorEntryKey(entry: DecorOptimizerEntry): string {
  if (entry.uid != null && Number(entry.uid) > 0)
    return `u${Number(entry.uid)}`
  return `i${Number(entry.itemId) || 0}#${Number(entry.colorId) || 0}#${Number(entry.score) || 0}`
}

export interface DecorSwapPlan {
  /** 待收回：当前已放置但不在目标组合里的条目（带 slot）。 */
  recalls: DecorOptimizerEntry[]
  /** 待放置：目标组合里当前未放置的条目（带 uid）。 */
  places: DecorOptimizerEntry[]
  /** 已是目标组合，无需改动。 */
  unchanged: boolean
}

/** 比对当前装扮与目标组合，得出先收回、后放置的差异清单。 */
export function planDecorSwap(placed: DecorOptimizerEntry[], target: DecorOptimizerEntry[]): DecorSwapPlan {
  const targetKeys = new Set(target.map(decorEntryKey))
  const placedKeys = new Set(placed.map(decorEntryKey))
  const recalls = placed.filter(entry => !targetKeys.has(decorEntryKey(entry)))
  const places = target.filter(entry => !placedKeys.has(decorEntryKey(entry)))
  return { recalls, places, unchanged: recalls.length === 0 && places.length === 0 }
}
