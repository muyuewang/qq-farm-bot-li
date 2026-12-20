<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { formatDuration, useRanchActions, useRanchClock, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useRanchStore } from '@/stores/ranch'

const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('decor')
const { disabled, request } = useRanchActions()
const { remainingSeconds } = useRanchClock()

const decor = computed<any>(() => state.value?.decor || null)
const placed = computed<any[]>(() => decor.value?.placed || [])
const available = computed<any[]>(() => decor.value?.available || [])
const full = computed(() => !!decor.value && decor.value.placedCount >= decor.value.limit)
const pendingGifts = computed(() => Number(decor.value?.pendingGifts) || 0)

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
                <b>{{ buff.colorName }}</b>
                <span>{{ buff.buffName }}</span>
                <em>{{ formatPercent(buff.percent) }}</em>
                <small v-if="buff.count > 0">{{ buff.count }}/{{ decor.limit }}</small>
              </span>
            </div>
          </div>
          <p class="decor-note">
            同色系光环效果相加，最多同时放置 {{ decor.limit }} 只，可不同色系混搭。
            <template v-if="pendingGifts > 0">当前待领取闪耀礼包 ×{{ pendingGifts }}，领取后进入仓库道具。</template>
          </p>
        </div>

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

        <p class="decor-footnote">已放置在场景中的闪耀动物会显示为「当前」，掉落的闪耀礼包可在这里直接领取并进入仓库道具；收回前会确认同色光环档位变化，收回后可在下方重新放置。</p>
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
  box-shadow: inset 0 1px 0 var(--glass-highlight), var(--ui-shadow-sm);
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
  gap: 5px;
  padding: 5px 9px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  color: var(--ui-subtle);
  font-size: 12px;
}

.decor-chip.is-active {
  color: var(--ui-ink);
  border-color: color-mix(in srgb, var(--ui-primary) 40%, var(--ui-border));
  background: var(--ui-primary-soft);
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
  box-shadow: inset 0 1px 0 var(--glass-highlight), var(--ui-shadow-sm);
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
</style>
