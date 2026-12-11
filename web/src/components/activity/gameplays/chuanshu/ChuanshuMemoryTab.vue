<script setup lang="ts">
import type { TravelActivityDto, TravelCardDto } from '@/stores/travel'
import { computed, ref } from 'vue'
import { travelAsset } from './assets'

const props = defineProps<{ activity: TravelActivityDto | null }>()

const expanded = ref(false)
const PREVIEW = 10
/** 加载失败的卡面回落到首字水印，避免出现裂图 */
const failedCards = ref(new Set<string>())
function markFailed(id: string) {
  failedCards.value = new Set(failedCards.value).add(id)
}

const cards = computed<TravelCardDto[]>(() => props.activity?.collection.cards ?? [])
const owned = computed(() => props.activity?.collection.owned ?? 0)
const total = computed(() => props.activity?.collection.total ?? 0)
const visibleCards = computed(() => (expanded.value ? cards.value : cards.value.slice(0, PREVIEW)))
const hiddenCount = computed(() => Math.max(0, total.value - PREVIEW))
const diaries = computed(() => props.activity?.diaries ?? [])

const RARITY_TONE: Record<number, string> = {
  1: 'sand',
  2: 'jade',
  3: 'amber',
  4: 'violet',
  5: 'crimson',
}

function tone(card: TravelCardDto) {
  return RARITY_TONE[card.rarity] || 'sand'
}

function artStyle(card: TravelCardDto) {
  const initial = card.name.slice(0, 1)
  return {
    '--card-tone': `var(--chuanshu-${tone(card)})`,
    '--card-initial': `"${initial}"`,
  }
}

function stars(count: number) {
  return '★'.repeat(Math.max(1, Math.min(5, count || 1)))
}
</script>

<template>
  <div class="memory">
    <div class="memory__main">
      <section class="panel">
        <header class="panel__head">
          <div class="panel__title">
            <h3>四川图鉴</h3>
            <p>先看看旅途中可能遇见的明信片。</p>
          </div>
          <div class="panel__stat">
            <b>{{ owned }}</b><i>/</i><span>{{ total }} 种</span>
          </div>
        </header>

        <p class="hint">
          今日还可赠送 3 · 索要 1
        </p>

        <div class="cards">
          <article v-for="card in visibleCards" :key="card.id" class="card" :class="{ 'card--owned': card.owned }">
            <div class="card__art" :style="artStyle(card)">
              <img
                v-if="card.image && !failedCards.has(card.id)"
                class="card__art-img"
                :src="travelAsset(card.image)"
                alt=""
                loading="lazy"
                @error="markFailed(card.id)"
              >
              <span v-else class="card__watermark" />
              <span class="card__stars">{{ stars(card.rarity) }}</span>
            </div>
            <div class="card__meta">
              <b>{{ card.name }}</b>
              <span class="card__line">
                <span class="card__city">{{ card.city || '四川' }}</span>
                <span class="card__stars-text">{{ stars(card.rarity) }}</span>
              </span>
              <span class="card__state">{{ card.owned ? '已收录' : '未收录' }}</span>
            </div>
          </article>
          <div v-if="!cards.length" class="empty">
            还没有拿到图鉴数据
          </div>
        </div>

        <button v-if="hiddenCount" type="button" class="more" @click="expanded = !expanded">
          <span>{{ expanded ? '收起图鉴' : `其余 ${hiddenCount} 张明信片` }}</span>
          <i :class="{ 'more__arrow--open': expanded }" />
        </button>
      </section>
    </div>

    <aside class="memory__side">
      <section class="panel">
        <header class="panel__head panel__head--tight">
          <div class="panel__title">
            <h3>收集奖励</h3>
            <p>这里只看门槛与领取状态。</p>
          </div>
        </header>
        <ul class="rewards">
          <li v-for="row in activity?.collection.rewards ?? []" :key="row.target" class="rewards__row">
            <span class="rewards__icon">{{ row.item.name.slice(0, 1) }}</span>
            <div class="rewards__text">
              <b>{{ row.item.name }}</b>
              <small>×{{ row.item.count }}</small>
            </div>
            <div class="rewards__need">
              <b>{{ row.target }} 种</b>
              <small>{{ row.state === 'claimable' ? '可领取' : '未达成' }}</small>
            </div>
          </li>
        </ul>
      </section>

      <section class="panel">
        <header class="panel__head panel__head--tight">
          <div class="panel__title">
            <h3>游记日记</h3>
          </div>
          <span class="panel__count">{{ diaries.length }} 条</span>
        </header>
        <div class="diary-empty">
          <span class="diary-empty__mark">♪</span>
          <b>还没有日记</b>
          <p>宠物第一次归家后，旅行足迹会出现在这里。</p>
        </div>
      </section>
    </aside>
  </div>
</template>

<style scoped>
.memory {
  --chuanshu-sand: #c9a36a;
  --chuanshu-jade: #5f9a86;
  --chuanshu-amber: #cf8b3f;
  --chuanshu-violet: #8a7cb8;
  --chuanshu-crimson: #c1605a;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 16px;
  align-items: start;
}
.memory__main,
.memory__side {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.panel {
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.panel__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.panel__head--tight {
  margin-bottom: 10px;
}
.panel__title h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--ui-ink);
}
.panel__title p {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--ui-muted);
}
.panel__stat {
  display: flex;
  align-items: baseline;
  gap: 3px;
  color: var(--ui-muted);
}
.panel__stat b {
  font-size: 19px;
  font-weight: 700;
  color: var(--ui-ink);
}
.panel__stat i {
  font-style: normal;
  font-size: 12px;
}
.panel__stat span,
.panel__count {
  font-size: 12px;
  color: var(--ui-muted);
}
.hint {
  margin: 10px 0 0;
  font-size: 11px;
  color: var(--ui-subtle);
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 12px;
  margin-top: 12px;
}
.card {
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}
.card:hover {
  transform: translateY(-2px);
  box-shadow: var(--ui-shadow-md);
}
.card__art {
  position: relative;
  aspect-ratio: 16 / 11;
  overflow: hidden;
  background:
    radial-gradient(circle at 26% 22%, color-mix(in srgb, var(--card-tone) 45%, transparent), transparent 62%),
    linear-gradient(150deg, color-mix(in srgb, var(--card-tone) 24%, var(--ui-surface-solid)), var(--ui-surface-soft));
}
.card__art-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.card__watermark {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 44px;
  font-weight: 700;
  color: color-mix(in srgb, var(--card-tone) 42%, transparent);
  content: '';
}
.card__watermark::after {
  content: var(--card-initial);
  letter-spacing: 2px;
  text-shadow: 0 2px 8px color-mix(in srgb, var(--card-tone) 26%, transparent);
}
.card__stars {
  position: absolute;
  top: 8px;
  right: 9px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  letter-spacing: 1px;
  color: #fff;
  background: color-mix(in srgb, var(--card-tone) 82%, #000 6%);
}
.card--owned .card__art {
  filter: none;
}
.card:not(.card--owned) .card__art-img {
  filter: grayscale(1) saturate(0.3) opacity(0.68);
}
.card__meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 9px 11px 11px;
}
.card__meta b {
  font-size: 13px;
  color: var(--ui-ink);
}
.card__line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.card__city {
  font-size: 11px;
  color: var(--ui-muted);
}
.card__stars-text {
  font-size: 10px;
  letter-spacing: 1px;
  color: var(--ui-subtle);
}
.card__state {
  font-size: 11px;
  color: var(--ui-subtle);
}
.card--owned .card__state {
  color: var(--ui-primary);
}
.more {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  margin-top: 12px;
  padding: 9px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  font-size: 12px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  cursor: pointer;
}
.more:hover {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
}
.more i {
  width: 7px;
  height: 7px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(45deg) translateY(-2px);
  transition: transform 0.18s ease;
}
.more__arrow--open {
  transform: rotate(-135deg) translateY(-2px);
}
.rewards {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.rewards__row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 6px;
  border-radius: 9px;
}
.rewards__row:hover {
  background: var(--ui-surface-soft);
}
.rewards__icon {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex: none;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  font-size: 12px;
  font-weight: 700;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.rewards__text {
  display: flex;
  align-items: baseline;
  gap: 4px;
  flex: 1;
  min-width: 0;
}
.rewards__text b {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rewards__text small {
  font-size: 11px;
  color: var(--ui-muted);
}
.rewards__need {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  flex: none;
}
.rewards__need b {
  font-size: 12px;
  color: var(--ui-ink);
}
.rewards__need small {
  font-size: 10.5px;
  color: var(--ui-subtle);
}
.diary-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 22px 12px 14px;
  border: 1px dashed var(--ui-border-strong);
  border-radius: 11px;
  text-align: center;
}
.diary-empty__mark {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  font-size: 15px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}
.diary-empty b {
  font-size: 12.5px;
  color: var(--ui-ink);
}
.diary-empty p {
  margin: 0;
  font-size: 11px;
  color: var(--ui-subtle);
}
.empty {
  padding: 28px 12px;
  font-size: 12px;
  color: var(--ui-subtle);
  text-align: center;
}
@media (max-width: 1080px) {
  .memory {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
