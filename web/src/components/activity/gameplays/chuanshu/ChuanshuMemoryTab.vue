<script setup lang="ts">
import type { TravelActivityDto, TravelCardDto, TravelCollectionDto } from '@/stores/travel'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { travelAsset } from './assets'

const props = defineProps<{ activity: TravelActivityDto | null }>()

/** 旅行纪念两个分册：明信片册 / 文创藏品（游戏里就是这两个 tab） */
const tab = ref<'cards' | 'collections'>('cards')
const expanded = ref(false)
const PREVIEW = 10
/** 点开的藏品：详情弹层（描述 + 效果 + 获取途径） */
const pickedCollection = ref<TravelCollectionDto | null>(null)
function openCollection(item: TravelCollectionDto) {
  pickedCollection.value = item
}
function closeCollection() {
  pickedCollection.value = null
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape')
    closeCollection()
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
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
const collections = computed(() => props.activity?.collections ?? [])
const ownedCollections = computed(() => collections.value.filter(item => item.owned).length)
const cardChip = computed(() => props.activity?.cardChip ?? null)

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
    <div class="memory__tabs" role="tablist">
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'cards'"
        class="memory__tab"
        :class="{ 'memory__tab--on': tab === 'cards' }"
        @click="tab = 'cards'"
      >
        明信片册
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'collections'"
        class="memory__tab"
        :class="{ 'memory__tab--on': tab === 'collections' }"
        @click="tab = 'collections'"
      >
        文创藏品
      </button>
    </div>

    <div v-if="tab === 'cards'" class="memory__body">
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

        <!-- 卡牌碎片·川蜀：用于兑换川蜀明信片卡牌，背包里 1010 的数量 -->
        <div v-if="cardChip" class="chip">
          <img v-if="cardChip.image" class="chip__art" :src="travelAsset(cardChip.image)" alt="">
          <div class="chip__text">
            <b>{{ cardChip.name }}</b>
            <small>{{ cardChip.desc || '用于兑换川蜀获取的明信片卡牌。' }}</small>
          </div>
          <span class="chip__count">持有 <b>{{ cardChip.count }}</b></span>
        </div>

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

    <div v-else class="memory__body memory__body--single">
      <section class="panel">
        <header class="panel__head">
          <div class="panel__title">
            <h3>{{ collections[0]?.series || '文创藏品' }}</h3>
            <p>川蜀纪行限定文创，全部收进珍藏室。</p>
          </div>
          <div class="panel__stat">
            <b>{{ ownedCollections }}</b><i>/</i><span>{{ collections.length }} 件</span>
          </div>
        </header>

        <div class="collects">
          <article
            v-for="item in collections"
            :key="item.id"
            class="collect"
            :class="{ 'collect--owned': item.owned }"
            :style="item.rarityColor ? { '--collect-tone': `#${item.rarityColor}` } : null"
            role="button"
            tabindex="0"
            @click="openCollection(item)"
            @keydown.enter="openCollection(item)"
            @keydown.space.prevent="openCollection(item)"
          >
            <div class="collect__art">
              <img v-if="item.image" :src="travelAsset(item.image)" alt="" loading="lazy">
              <span v-else class="collect__mark">藏</span>
            </div>
            <b class="collect__name">{{ item.name }}</b>
            <small class="collect__state">{{ item.owned ? (item.count > 1 ? `已收录 ×${item.count}` : '已收录') : '未收集' }}</small>
          </article>
          <div v-if="!collections.length" class="empty">
            还没有藏品数据
          </div>
        </div>

        <p v-if="collections.length" class="collects__hint">
          点击任意藏品查看描述与获取途径
        </p>
      </section>
    </div>

    <!-- 藏品详情：描述 / 陈列效果 / 获取途径 -->
    <Teleport to="body">
      <div v-if="pickedCollection" class="sview" @click.self="closeCollection">
        <div class="sview__card" role="dialog" aria-modal="true" :aria-label="pickedCollection.name">
          <button type="button" class="sview__close" aria-label="关闭" @click="closeCollection">
            ×
          </button>
          <div
            class="sview__art"
            :style="pickedCollection.rarityColor ? { '--collect-tone': `#${pickedCollection.rarityColor}` } : null"
          >
            <img v-if="pickedCollection.image" :src="travelAsset(pickedCollection.image)" alt="">
            <span v-else class="collect__mark">藏</span>
            <span class="sview__star">{{ stars(pickedCollection.rarity) }}</span>
          </div>
          <div class="sview__body">
            <div class="sview__tags">
              <span class="sview__tag">{{ pickedCollection.series || '蜀不胜数' }}</span>
              <span class="sview__tag sview__tag--soft">{{ pickedCollection.owned ? '已收录' : '未收集' }}</span>
            </div>
            <h3>{{ pickedCollection.name }}</h3>
            <p v-if="pickedCollection.effectDesc" class="sview__effect">
              {{ pickedCollection.effectDesc }}
            </p>
            <p class="sview__desc">
              {{ pickedCollection.desc || '暂无藏品描述。' }}
            </p>
            <dl class="sview__rows">
              <div>
                <dt>获取途径</dt>
                <dd>{{ pickedCollection.wayDesc || '川蜀旅途中随机获得' }}</dd>
              </div>
              <div>
                <dt>陈列位置</dt>
                <dd>珍藏室 · {{ pickedCollection.series || '蜀不胜数' }}系列</dd>
              </div>
              <div v-if="pickedCollection.owned">
                <dt>持有数量</dt>
                <dd>{{ pickedCollection.count }} 件</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.memory {
  --chuanshu-sand: #c9a36a;
  --chuanshu-jade: #5f9a86;
  --chuanshu-amber: #cf8b3f;
  --chuanshu-violet: #8a7cb8;
  --chuanshu-crimson: #c1605a;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.memory__tabs {
  display: inline-flex;
  gap: 4px;
  align-self: flex-start;
  padding: 3px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-soft);
}
.memory__tab {
  padding: 5px 16px;
  border: none;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-muted);
  background: transparent;
  cursor: pointer;
  transition: color 0.15s ease, background 0.15s ease;
}
.memory__tab:hover {
  color: var(--ui-ink);
}
.memory__tab--on {
  color: var(--chuanshu-accent);
  background: var(--ui-surface-solid);
  box-shadow: 0 1px 3px rgb(0 0 0 / 8%);
}
.memory__body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 16px;
  align-items: start;
}
.memory__body--single {
  grid-template-columns: minmax(0, 1fr);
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
.chip {
  display: flex;
  align-items: center;
  gap: 9px;
  margin: 0 0 12px;
  padding: 8px 11px;
  border: 1px dashed color-mix(in srgb, var(--chuanshu-accent) 32%, var(--ui-border));
  border-radius: 10px;
  background: color-mix(in srgb, var(--chuanshu-accent-soft) 40%, transparent);
}
.chip__art {
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: 8px;
  object-fit: contain;
  background: var(--ui-surface-solid);
}
.chip__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
  min-width: 0;
}
.chip__text b {
  font-size: 12px;
  color: var(--ui-ink);
}
.chip__text small {
  font-size: 10.5px;
  color: var(--ui-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chip__count {
  flex: none;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 10.5px;
  color: var(--chuanshu-accent);
  background: var(--ui-surface-solid);
}
.chip__count b {
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}
.collects {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 12px;
  margin-top: 4px;
}
.collect {
  --collect-tone: var(--chuanshu-accent);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 12px 10px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
  transition: transform 0.15s ease, border-color 0.15s ease;
}
.collect:hover {
  transform: translateY(-1px);
  border-color: color-mix(in srgb, var(--collect-tone) 40%, var(--ui-border));
}
.collect__art {
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 1 / 1;
  border-radius: 10px;
  overflow: hidden;
  background: radial-gradient(circle at 50% 38%,
    color-mix(in srgb, var(--collect-tone) 22%, transparent),
    color-mix(in srgb, var(--collect-tone) 8%, transparent));
}
.collect__art img {
  width: 88%;
  height: 88%;
  object-fit: contain;
}
.collect__mark {
  font-size: 22px;
  font-weight: 700;
  color: color-mix(in srgb, var(--collect-tone) 60%, var(--ui-subtle));
}
.collect__name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-ink);
}
.collect__state {
  font-size: 10.5px;
  color: var(--ui-subtle);
}
.collect--owned {
  border-color: color-mix(in srgb, var(--collect-tone) 46%, var(--ui-border));
  background: color-mix(in srgb, var(--collect-tone) 10%, var(--ui-surface-solid));
}
.collect--owned .collect__state {
  color: #2f7a5a;
}
.collect:not(.collect--owned) .collect__art img {
  filter: grayscale(0.85) opacity(0.55);
}
.collect {
  cursor: pointer;
}
.collect:focus-visible {
  outline: 2px solid var(--collect-tone);
  outline-offset: 2px;
}
.collects__hint {
  margin: 10px 0 0;
  font-size: 11px;
  color: var(--ui-subtle);
  text-align: center;
}
/* 藏品详情弹层：Teleport 到 body，取不到页面的 --chuanshu-* 变量，这里直接给 fallback */
.sview {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgb(18 22 20 / 46%);
  backdrop-filter: blur(3px);
  animation: sview-fade 0.16s ease-out;
}
.sview__card {
  --collect-tone: var(--chuanshu-accent, #c96a35);
  position: relative;
  display: flex;
  width: min(600px, 100%);
  max-height: calc(100vh - 40px);
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: 18px;
  background: var(--ui-surface-solid);
  box-shadow: 0 24px 64px rgb(0 0 0 / 26%);
  animation: sview-pop 0.18s ease-out;
}
.sview__close {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--ui-border);
  border-radius: 50%;
  font-size: 17px;
  line-height: 1;
  color: var(--ui-muted);
  background: color-mix(in srgb, var(--ui-surface-solid) 82%, transparent);
  cursor: pointer;
}
.sview__close:hover {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
}
.sview__art {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  width: 210px;
  background:
    radial-gradient(circle at 50% 42%, color-mix(in srgb, var(--collect-tone) 30%, transparent), transparent 68%),
    linear-gradient(160deg, color-mix(in srgb, var(--collect-tone) 14%, var(--ui-surface-soft)), var(--ui-surface-soft));
}
.sview__art img {
  width: 84%;
  height: 84%;
  object-fit: contain;
  filter: drop-shadow(0 10px 18px color-mix(in srgb, var(--collect-tone) 26%, transparent));
}
.sview__star {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 11px;
  letter-spacing: 2px;
  color: #fff;
  background: color-mix(in srgb, var(--collect-tone) 78%, #000 8%);
}
.sview__body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
  min-width: 0;
  padding: 22px 22px 20px;
  overflow-y: auto;
}
.sview__tags {
  display: flex;
  gap: 6px;
}
.sview__tag {
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 10.5px;
  color: color-mix(in srgb, var(--collect-tone) 86%, #000 10%);
  background: color-mix(in srgb, var(--collect-tone) 14%, transparent);
}
.sview__tag--soft {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}
.sview__body h3 {
  margin: 2px 0 0;
  font-size: 19px;
  font-weight: 700;
  color: var(--ui-ink);
  letter-spacing: 0.5px;
}
.sview__effect {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: color-mix(in srgb, var(--collect-tone) 78%, var(--ui-ink));
}
.sview__desc {
  margin: 2px 0 4px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--ui-muted);
}
.sview__rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 11px;
  background: var(--ui-surface-soft);
}
.sview__rows > div {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.sview__rows dt {
  flex: none;
  width: 60px;
  font-size: 11px;
  color: var(--ui-subtle);
}
.sview__rows dd {
  margin: 0;
  font-size: 12px;
  color: var(--ui-ink);
}
@keyframes sview-fade {
  from { opacity: 0; }
}
@keyframes sview-pop {
  from { opacity: 0; transform: translateY(8px) scale(0.985); }
}
@media (max-width: 640px) {
  .sview__card {
    flex-direction: column;
  }
  .sview__art {
    width: 100%;
    height: 190px;
  }
}
</style>
