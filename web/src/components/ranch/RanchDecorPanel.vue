<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, ref } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import { formatDuration, useRanchActions, useRanchClock, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useRanchStore } from '@/stores/ranch'
import { useToastStore } from '@/stores/toast'
import {
  currentDecorRank,
  DECOR_AURA_COLORS,
  DECOR_WEIGHT_PRESETS,
  decorAuraColor,
  decorEntryLabel,
  evaluateDecorCombo,
  formatDecorPct,
  formatDecorScore,
  planDecorSwap,
  rankDecorCombos,
} from '@/utils/decor-optimizer'

const ranch = useRanchStore()
const { state, loading } = storeToRefs(ranch)
const { currentAccountId } = storeToRefs(useAccountStore())
const toast = useToastStore()
const { refresh } = useRanchLoader('decor')
const { disabled, request } = useRanchActions()
const { remainingSeconds } = useRanchClock()

const decor = computed<any>(() => state.value?.decor || null)
const placed = computed<any[]>(() => decor.value?.placed || [])
const available = computed<any[]>(() => decor.value?.available || [])
const full = computed(() => !!decor.value && decor.value.placedCount >= decor.value.limit)
const pendingGifts = computed(() => Number(decor.value?.pendingGifts) || 0)

/* 搭配建议：权重预设 + 只数/数值模式（纯本地估算，不触发放置操作） */
const presetIndex = ref(0)
const flatMode = ref(false)
const activeWeights = computed<Record<string, number>>(() => {
  const preset = DECOR_WEIGHT_PRESETS[presetIndex.value] || DECOR_WEIGHT_PRESETS[0]!
  return preset.weights
})
const pool = computed<any[]>(() => [...placed.value, ...available.value])
const limit = computed(() => Number(decor.value?.limit) || 3)

const currentEval = computed(() => evaluateDecorCombo(placed.value, activeWeights.value, flatMode.value))
const currentRank = computed(() => currentDecorRank(placed.value, pool.value, activeWeights.value, {
  flatMode: flatMode.value,
  limit: limit.value,
}))
const ranked = computed(() => rankDecorCombos(pool.value, activeWeights.value, {
  flatMode: flatMode.value,
  limit: limit.value,
  topN: 3,
}))
const activeBuffSummary = computed(() => (decor.value?.buffs || [])
  .filter((buff: any) => Number(buff.count) > 0 || Number(buff.percent) > 0)
  .map((buff: any) => `${buff.colorName} ${formatDecorPct(Number(buff.percent))}`))

function comboPctList(evalRow: any) {
  return DECOR_AURA_COLORS
    .map(color => ({ ...color, pct: evalRow.pct[color.key] || 0, weight: Number(activeWeights.value[color.key]) || 0 }))
    .filter(item => item.pct > 0.005 || item.weight > 0)
}

function diffText(score: number) {
  const diff = score - currentEval.value.score
  if (Math.abs(diff) < 0.005)
    return '持平'
  return diff > 0 ? `+${formatDecorScore(diff)}` : formatDecorScore(diff)
}

function diffClass(score: number) {
  const diff = score - currentEval.value.score
  if (Math.abs(diff) < 0.005)
    return 'is-flat'
  return diff > 0 ? 'is-up' : 'is-down'
}

/* 推荐方案一键替换：先收回多余、再放置缺额，串行报价执行，失败即中断刷新 */
const applying = ref(false)
const swapTarget = ref<any>(null)
const swapPlan = computed(() => swapTarget.value ? planDecorSwap(placed.value, swapTarget.value.combo) : null)

function applyCombo(row: any) {
  if (disabled.value || applying.value)
    return
  const plan = planDecorSwap(placed.value, row.combo)
  if (plan.unchanged) {
    toast.info('当前装扮已是该组合')
    return
  }
  swapTarget.value = row
}

function cancelSwap() {
  if (!applying.value)
    swapTarget.value = null
}

async function confirmSwap() {
  const target = swapTarget.value
  if (!target || applying.value)
    return
  const accountId = String(currentAccountId.value || '')
  if (!accountId)
    return
  const plan = planDecorSwap(placed.value, target.combo)
  applying.value = true
  try {
    for (const entry of plan.recalls) {
      const quote = await ranch.quote(accountId, 'recallDecor', { slot: entry.slot })
      if (!quote)
        throw new Error('收回报价读取失败，请刷新核对')
      const ok = await ranch.execute(accountId, 'recallDecor', { slot: entry.slot }, quote.expected)
      if (!ok)
        throw new Error(`收回 ${entry.name} 未生效`)
    }
    for (const entry of plan.places) {
      const quote = await ranch.quote(accountId, 'placeDecor', { uid: entry.uid })
      if (!quote)
        throw new Error('放置报价读取失败，请刷新核对')
      const ok = await ranch.execute(accountId, 'placeDecor', { uid: entry.uid }, quote.expected)
      if (!ok)
        throw new Error(`放置 ${entry.name} 未生效`)
    }
    await ranch.reload(accountId)
    toast.success('已按推荐组合替换装扮')
    swapTarget.value = null
  }
  catch (error: any) {
    toast.error(error?.message || '替换中断，请刷新核对装扮')
    await ranch.reload(accountId)
  }
  finally {
    applying.value = false
  }
}

function nextDropText(entry: any) {
  if (!entry?.nextDropAtMs)
    return ''
  const seconds = remainingSeconds(entry.nextDropAtMs)
  return seconds > 0 ? `${formatDuration(seconds)}后掉落` : '即将掉落'
}

function formatPercent(value: number) {
  const percent = Number(value) || 0
  return percent > 0 ? `+${percent}%` : '0%'
}

function titleOf(entry: any) {
  return `${entry.colorName} · ${entry.tierName} ${entry.score}`
}

function buffTitle(buff: any) {
  const parts = [buff.desc]
  if (Number(buff.basePercent) > 0 || Number(buff.extraPercent) > 0)
    parts.push(`基础 ${formatPercent(buff.basePercent)} / 额外 ${formatPercent(buff.extraPercent)}`)
  return parts.filter(Boolean).join(' · ')
}

function place(entry: any) {
  if (!entry?.uid || full.value)
    return
  void request('placeDecor', { uid: entry.uid })
}

function claimGift(entry: any) {
  if (!entry?.slot || Number(entry.pendingGifts) <= 0)
    return
  void request('claimDecorReward', { slot: entry.slot })
}

function recall(entry: any) {
  if (!entry?.slot)
    return
  void request('recallDecor', { slot: entry.slot })
}
</script>

<template>
  <div class="personal-panel">
    <RanchGate @retry="refresh">
      <div class="decor-bar">
        <div class="decor-bar__title">
          <span class="decor-bar__icon" aria-hidden="true"><span class="i-carbon-star" /></span>
          <div>
            <strong>牧场装扮 · 闪耀动物</strong>
            <small>放置闪耀成体，获得对应色系光环加成</small>
          </div>
        </div>
        <NButton circle quaternary size="small" title="刷新装扮" aria-label="刷新装扮" :loading="loading" @click="refresh">
          <template #icon>
            <span class="i-carbon-renew" />
          </template>
        </NButton>
      </div>

      <EmptyState
        v-if="!decor && !loading"
        title="暂无装扮信息"
        description="请在牧场中解锁闪耀动物并刷新装扮"
        icon="i-carbon-star"
      />

      <template v-else-if="decor">
        <div class="decor-overview">
          <div class="decor-overview__head">
            <div>
              <span>光环加成上限</span>
              <strong>{{ decor.placedCount }}/{{ decor.limit }}</strong>
            </div>
            <div class="decor-overview__chips">
              <span
                v-for="buff in decor.buffs"
                :key="buff.colorId"
                class="decor-chip"
                :class="{ 'is-active': buff.count > 0 || buff.percent > 0 }"
                :title="buffTitle(buff)"
              >
                <b class="shine-tag" :class="`shine-tag--${decorAuraColor(buff.colorId)?.key || ''}`">{{ buff.colorName }}</b>
                <span>{{ buff.buffName }}</span>
                <em>{{ formatPercent(buff.percent) }}</em>
                <small v-if="buff.count > 0">{{ buff.count }}/{{ decor.limit }}</small>
              </span>
            </div>
          </div>
          <p class="decor-note">
            同色系光环效果相加，最多同时放置 {{ decor.limit }} 只，可不同色系混搭。
            <template v-if="pendingGifts > 0">
              当前待领取闪耀礼包 ×{{ pendingGifts }}，领取后进入仓库道具。
            </template>
          </p>
        </div>

        <section v-if="pool.length" class="decor-optimizer">
          <header class="decor-optimizer__head">
            <div>
              <strong>搭配建议</strong>
              <small>按所选偏好枚举持有动物，给出 Top 组合</small>
            </div>
          </header>

          <div class="decor-optimizer__tools">
            <div class="decor-optimizer__presets">
              <button
                v-for="(preset, index) in DECOR_WEIGHT_PRESETS"
                :key="preset.name"
                type="button"
                class="preset-pill"
                :class="{ 'is-active': index === presetIndex }"
                @click="presetIndex = index"
              >
                {{ preset.name }}
              </button>
            </div>
            <label class="decor-optimizer__flat">
              <input v-model="flatMode" type="checkbox">
              只数模式（每只同色动物贡献相同，不按数值加权）
            </label>
          </div>

          <div class="decor-optimizer__current">
            <span class="decor-optimizer__current-label">当前方案</span>
            <span v-if="activeBuffSummary.length" class="decor-optimizer__current-buffs">{{ activeBuffSummary.join(' · ') }}</span>
            <span class="decor-optimizer__current-score">
              综合分 {{ formatDecorScore(currentEval.score) }}
              <template v-if="currentRank">· 第 {{ currentRank.rank }}/{{ currentRank.total }} 名</template>
            </span>
          </div>

          <ol v-if="ranked.length" class="decor-optimizer__list">
            <li
              v-for="(row, index) in ranked"
              :key="index"
              class="opt-row"
              :class="{ 'is-current': currentRank && index === currentRank.rank - 1, 'is-actionable': !(disabled || applying) }"
              role="button"
              tabindex="0"
              @click="applyCombo(row)"
              @keydown.enter="applyCombo(row)"
            >
              <span class="opt-row__rank">#{{ index + 1 }}</span>
              <div class="opt-row__main">
                <div class="opt-row__combo">
                  <span
                    v-for="entry in row.combo"
                    :key="entry.uid ?? entry.itemId"
                    class="opt-chip"
                  >
                    <b class="shine-tag" :class="`shine-tag--${decorAuraColor(entry.colorId)?.key || ''}`">
                      {{ decorAuraColor(entry.colorId)?.name || '未知' }}
                    </b>
                    <span class="opt-chip__text">{{ entry.name }}<template v-if="entry.tierName">·{{ entry.tierName }}</template>({{ entry.score }})</span>
                  </span>
                </div>
                <div class="opt-row__pct">
                  <span v-for="item in comboPctList(row)" :key="item.key" class="opt-pct">
                    <b class="shine-tag" :class="`shine-tag--${item.key}`">{{ item.name }}</b>
                    <span class="opt-pct__text">{{ item.attr }} {{ formatDecorPct(item.pct) }}</span>
                  </span>
                </div>
              </div>
              <div class="opt-row__side">
                <span class="opt-row__score">{{ formatDecorScore(row.score) }}</span>
                <span class="opt-row__diff" :class="diffClass(row.score)">{{ diffText(row.score) }}</span>
                <NButton
                  size="small"
                  quaternary
                  :disabled="disabled || applying"
                  @click.stop="applyCombo(row)"
                >
                  采用
                </NButton>
              </div>
            </li>
          </ol>

          <p class="decor-optimizer__note">
            加成按当前在线样本反推系数估算（蓝/白/黑为参考值），仅供挑选方向；实际光环以放置后服务端回包为准。
          </p>
        </section>

        <ConfirmModal
          :show="!!swapTarget"
          title="替换为该组合"
          message=""
          :loading="applying"
          confirm-text="采用该组合"
          @cancel="cancelSwap"
          @confirm="confirmSwap"
        >
          <div v-if="swapPlan" class="swap-confirm">
            <div v-if="swapPlan.recalls.length" class="swap-confirm__group">
              <h4>收回 {{ swapPlan.recalls.length }} 只</h4>
              <p v-for="entry in swapPlan.recalls" :key="`r-${entry.slot}`" class="swap-confirm__line">
                {{ decorEntryLabel(entry) }}
              </p>
            </div>
            <div v-if="swapPlan.places.length" class="swap-confirm__group">
              <h4>放置 {{ swapPlan.places.length }} 只</h4>
              <p v-for="entry in swapPlan.places" :key="`p-${entry.uid}`" class="swap-confirm__line">
                {{ decorEntryLabel(entry) }}
              </p>
            </div>
            <p class="swap-confirm__hint">
              先收回腾出装扮位，再放入新组合；对应色系光环档位按服务端重新结算。
            </p>
          </div>
        </ConfirmModal>

        <section class="decor-section">
          <header class="decor-section__head">
            <div>
              <span>当前装扮</span>
              <strong>{{ placed.length }} / {{ decor.limit }}</strong>
            </div>
          </header>
          <div v-if="placed.length" class="decor-grid">
            <article v-for="entry in placed" :key="`placed-${entry.slot}-${entry.itemId}`" class="decor-card is-placed">
              <div class="decor-card__head">
                <img :src="entry.image" :alt="entry.name" loading="lazy">
                <div class="min-w-0 flex-1">
                  <h3>{{ entry.name }}</h3>
                  <span>{{ titleOf(entry) }}</span>
                </div>
                <span class="decor-card__badge">当前</span>
              </div>
              <div class="decor-card__foot">
                <span class="decor-card__slot">
                  <template v-if="entry.pendingGifts > 0">闪耀礼包 ×{{ entry.pendingGifts }} 待领取</template>
                  <template v-else-if="entry.nextDropAtMs > 0">{{ nextDropText(entry) }}</template>
                  <template v-else>已放置</template>
                </span>
                <div class="decor-card__actions">
                  <NButton v-if="entry.pendingGifts > 0" size="small" type="primary" :disabled="disabled" @click="claimGift(entry)">
                    领取礼包
                  </NButton>
                  <NButton size="small" :disabled="disabled" @click="recall(entry)">
                    收回
                  </NButton>
                </div>
              </div>
            </article>
          </div>
          <EmptyState
            v-else
            bare
            title="还没有放置闪耀动物"
            description="从下方可放置列表选择一只闪耀动物放入装扮位"
            icon="i-carbon-star"
          />
        </section>

        <section class="decor-section">
          <header class="decor-section__head">
            <div>
              <span>可放置闪耀动物</span>
              <strong>{{ available.length }} 只</strong>
            </div>
          </header>
          <div v-if="available.length" class="decor-grid">
            <article v-for="entry in available" :key="`available-${entry.uid}`" class="decor-card">
              <div class="decor-card__head">
                <img :src="entry.image" :alt="entry.name" loading="lazy">
                <div class="min-w-0 flex-1">
                  <h3>{{ entry.name }}</h3>
                  <span>{{ titleOf(entry) }}</span>
                </div>
              </div>
              <div class="decor-card__foot">
                <span class="decor-card__slot">{{ entry.colorName }}光环</span>
                <NButton size="small" type="primary" :disabled="disabled || full" @click="place(entry)">
                  {{ full ? '放置已满' : '放置' }}
                </NButton>
              </div>
            </article>
          </div>
          <EmptyState
            v-else
            bare
            title="没有可放置的闪耀动物"
            description="培育闪耀幼崽，放养成熟收获后即可获得闪耀成体"
            icon="i-carbon-chemistry"
          />
        </section>

        <p class="decor-footnote">
          已放置在场景中的闪耀动物会显示为「当前」，掉落的闪耀礼包可在这里直接领取并进入仓库道具；收回前会确认同色光环档位变化，收回后可在下方重新放置。
        </p>
      </template>
    </RanchGate>
  </div>
</template>

<style scoped>
.decor-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.decor-bar__title {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.decor-bar__icon {
  display: grid;
  width: 40px;
  height: 40px;
  flex: none;
  place-items: center;
  border-radius: 12px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 20px;
}

.decor-bar__title strong {
  display: block;
  color: var(--ui-ink);
  font-size: 15px;
}

.decor-bar__title small {
  display: block;
  margin-top: 2px;
  color: var(--ui-subtle);
  font-size: 12px;
}

.decor-overview {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}

.decor-overview__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.decor-overview__head > div:first-child {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.decor-overview__head span {
  color: var(--ui-subtle);
  font-size: 12px;
}

.decor-overview__head strong {
  color: var(--ui-ink);
  font-size: 22px;
  font-variant-numeric: tabular-nums;
}

.decor-overview__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.decor-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 6px;
  border-radius: 999px;
  color: var(--ui-subtle);
  font-size: 12px;
}

.decor-chip > span {
  min-width: 0;
}

.decor-chip.is-active {
  color: var(--ui-ink);
}

.shine-tag {
  display: inline-flex;
  align-items: center;
  flex: none;
  padding: 1px 8px;
  border-radius: 999px;
  color: #fff;
  font-size: 11px;
  font-weight: var(--fw-600);
  line-height: 1.6;
}

.shine-tag--gold {
  background: #c58b32;
}

.shine-tag--purple {
  background: #8a68b5;
}

.shine-tag--blue {
  background: #4b83c4;
}

.shine-tag--white {
  background: #a8a196;
}

.shine-tag--black {
  background: #4b4640;
}

.decor-chip b {
  font-weight: var(--fw-600);
}

.decor-chip em {
  font-style: normal;
  font-weight: var(--fw-600);
  font-variant-numeric: tabular-nums;
}

.decor-chip small {
  color: var(--ui-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.decor-note,
.decor-footnote {
  margin: 0;
  color: var(--ui-subtle);
  font-size: 12px;
}

.decor-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.decor-section__head span {
  display: block;
  color: var(--ui-subtle);
  font-size: 12px;
}

.decor-section__head strong {
  color: var(--ui-ink);
  font-size: 15px;
}

.decor-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr));
  gap: 14px;
}

.decor-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}

.decor-card.is-placed {
  border-color: color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
}

.decor-card__head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.decor-card__head img {
  width: 56px;
  height: 56px;
  flex: none;
  object-fit: contain;
}

.decor-card__head h3 {
  margin: 0;
  color: var(--ui-ink);
  font-size: 15px;
}

.decor-card__head span {
  display: block;
  margin-top: 2px;
  color: var(--ui-subtle);
  font-size: 12px;
}

.decor-card__badge {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 11px;
  font-weight: var(--fw-600);
}

.decor-card__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: auto;
}

.decor-card__actions {
  display: flex;
  gap: 6px;
}

.decor-card__slot {
  color: var(--ui-muted);
  font-size: 12px;
}

/* 搭配建议 */
.decor-optimizer {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}

.decor-optimizer__head strong {
  display: block;
  color: var(--ui-ink);
  font-size: 15px;
}

.decor-optimizer__head small {
  display: block;
  margin-top: 2px;
  color: var(--ui-subtle);
  font-size: 12px;
}

.decor-optimizer__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.decor-optimizer__presets {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.preset-pill {
  cursor: pointer;
  border: 1px solid var(--ui-border);
  background: var(--ui-surface);
  color: var(--ui-subtle);
  border-radius: 999px;
  padding: 5px 12px;
  font-size: 12.5px;
  transition: 0.15s;
}

.preset-pill.is-active {
  color: #fff;
  background: var(--ui-primary);
  border-color: var(--ui-primary);
}

.decor-optimizer__flat {
  display: inline-flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 6px;
  color: var(--ui-subtle);
  font-size: 12px;
  line-height: 1.5;
}

.decor-optimizer__flat input {
  flex: none;
  margin-top: 2px;
}

.decor-optimizer__current {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--ui-primary-soft);
}

.decor-optimizer__current-label {
  color: var(--ui-subtle);
  font-size: 12px;
}

.decor-optimizer__current-buffs {
  color: var(--ui-ink);
  font-size: 12.5px;
  font-weight: var(--fw-600);
}

.decor-optimizer__current-score {
  margin-left: auto;
  color: var(--ui-ink);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.decor-optimizer__list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.opt-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
}

.opt-row.is-actionable {
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background 0.15s ease;
}

.opt-row.is-actionable:hover {
  border-color: color-mix(in srgb, var(--ui-primary) 45%, var(--ui-border));
  background: var(--ui-primary-soft);
}

.opt-row.is-current {
  border-color: color-mix(in srgb, var(--ui-primary) 40%, var(--ui-border));
  background: var(--ui-primary-soft);
}

.opt-row__rank {
  flex: none;
  color: var(--ui-primary);
  font-weight: var(--fw-700, 700);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.opt-row__main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.opt-row__combo {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.opt-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  border-radius: 8px;
  background: var(--ui-primary-soft);
  color: var(--ui-ink);
  font-size: 12px;
}

.opt-chip__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.opt-row__pct {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}

.opt-pct {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--ui-subtle);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.opt-pct__text {
  flex: 1;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}

.opt-row__side {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.opt-row__side .n-button {
  margin-top: 4px;
}

.swap-confirm {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.swap-confirm__group h4 {
  margin: 0 0 6px;
  font-size: 13px;
  font-weight: var(--fw-600);
  color: var(--ui-ink);
}

.swap-confirm__line {
  margin: 0 0 4px;
  color: var(--ui-subtle);
  font-size: 12.5px;
}

.swap-confirm__hint {
  margin: 2px 0 0;
  color: var(--ui-subtle);
  font-size: 11.5px;
  line-height: 1.5;
}

.opt-row__score {
  color: var(--ui-ink);
  font-weight: var(--fw-600);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.opt-row__diff {
  font-size: 12px;
  font-weight: var(--fw-600);
  font-variant-numeric: tabular-nums;
}

.opt-row__diff.is-up {
  color: var(--ui-primary);
}

.opt-row__diff.is-down {
  color: var(--ui-danger);
}

.opt-row__diff.is-flat {
  color: var(--ui-subtle);
}

.decor-optimizer__note {
  margin: 0;
  color: var(--ui-subtle);
  font-size: 11.5px;
  line-height: 1.5;
}

@media (max-width: 640px) {
  .decor-overview__head {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  .decor-overview__chips {
    flex-direction: column;
    gap: 6px;
  }

  .decor-chip {
    width: 100%;
    padding: 5px 8px;
    gap: 8px;
  }

  .decor-chip > span {
    flex: 1;
  }

  .decor-chip em {
    margin-left: auto;
  }

  .decor-chip small {
    margin-left: 2px;
  }

  .decor-optimizer {
    padding: 12px;
    gap: 10px;
  }

  .opt-row {
    gap: 8px;
    padding: 10px;
  }

  .opt-row__combo {
    gap: 6px;
  }

  .opt-row__pct {
    gap: 6px 10px;
  }

  .opt-pct__text {
    flex: 1;
  }

  .opt-chip {
    font-size: 11px;
  }
}
</style>
