<script setup lang="ts">
import type { RareShopSlotDto } from '@/stores/commerce'
import { NButton } from 'naive-ui/es/button'
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import CommerceShopBar from '@/components/commerce/CommerceShopBar.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useCommerceStore } from '@/stores/commerce'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const commerceStore = useCommerceStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { rare, rareLoading, rareRefreshing, rarePurchasingIndex, error, notice } = storeToRefs(commerceStore)

const refreshOpen = ref(false)
const selected = ref<RareShopSlotDto | null>(null)
const count = ref(1)

function soldOut(slot: RareShopSlotDto) {
  return slot.remaining <= 0
}

/** 整格总价：单颗单价 × 剩余颗数，和游戏内卡面显示一致。 */
function slotTotal(slot: RareShopSlotDto) {
  if (slot.remaining <= 0)
    return slot.price.count
  return slot.price.count * slot.remaining
}

const currencies = computed(() => (rare.value?.currencies || []).map(currency => ({
  id: currency.id,
  name: currency.name,
  image: currency.image,
  amount: currency.balanceKnown ? currency.count : null,
})))

const refreshAt = computed(() => Math.max(0, Number(rare.value?.nextRefreshTime) || 0))
const status = computed(() => {
  if (!rare.value)
    return ''
  if (refreshAt.value <= 0)
    return '稀有货架 · 看广告可换一架'
  const seconds = Math.max(0, Math.floor((refreshAt.value - Date.now()) / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return `${hours > 0 ? `${hours}小时` : ''}${minutes}分后轮换`
})

const maxCount = computed(() => {
  const slot = selected.value
  if (!slot)
    return 1
  // 可买上限 = 剩余颗数；余额不够时压到余额能买的数量。
  const affordable = slot.price.count > 0 && slot.price.balance !== null
    ? Math.floor(slot.price.balance / slot.price.count)
    : slot.remaining
  return Math.max(1, Math.min(slot.remaining || 1, affordable, 999))
})

function load() {
  commerceStore.fetchRare(String(currentAccountId.value || ''))
}

function canBuy(slot: RareShopSlotDto) {
  return slot.available && slot.affordable === true && !soldOut(slot) && rarePurchasingIndex.value === null
}
function choose(slot: RareShopSlotDto) {
  if (!canBuy(slot))
    return
  selected.value = slot
  count.value = maxCount.value
}

async function confirmRefresh() {
  const ok = await commerceStore.refreshRare(String(currentAccountId.value || ''))
  refreshOpen.value = false
  if (ok)
    toast.success('已看完广告，稀有种子已刷新')
  else
    toast.error(error.value || '广告刷新失败，请稍后重试')
}

async function confirmPurchase() {
  const slot = selected.value
  if (!slot)
    return
  const ok = await commerceStore.purchaseRare(String(currentAccountId.value || ''), slot, count.value)
  if (ok) {
    toast.success(notice.value || '购买成功')
    selected.value = null
  }
  else {
    toast.error(error.value || '购买失败')
  }
}

watch(currentAccountId, () => {
  refreshOpen.value = false
  selected.value = null
  load()
})
onMounted(load)
</script>

<template>
  <div class="rare-shop">
    <CommerceShopBar
      :status="status"
      status-icon="i-carbon-flash"
      :currencies="currencies"
      :loading="rareLoading"
      :disabled="!currentAccountId"
      refresh-label="重新读取稀有商店"
      @refresh="load"
    />

    <div class="rare-toolbar">
      <p class="rare-hint">
        每天可看一次广告换一架稀有种子；已购买的会保留，未购买的会被替换。
      </p>
      <NButton
        type="primary"
        secondary
        size="small"
        :disabled="!currentAccountId || rareRefreshing || rarePurchasingIndex !== null"
        :loading="rareRefreshing"
        @click="refreshOpen = true"
      >
        <template #icon>
          <span class="i-carbon-video" />
        </template>
        看广告刷新
      </NButton>
    </div>

    <div v-if="(error && rare) || notice" class="shop-message" :class="{ 'is-success': !!notice && !error }" role="status">
      <span>{{ error || notice }}</span>
      <button type="button" title="关闭消息" aria-label="关闭消息" @click="commerceStore.clearMessages">
        <span class="i-carbon-close" />
      </button>
    </div>

    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="稀有货架与余额按当前账号读取" icon="i-carbon-user-avatar" />
    <div v-else-if="rareLoading && !rare" class="shop-loading">
      <span class="i-svg-spinners-90-ring-with-bg" />
    </div>
    <EmptyState v-else-if="!rare && error" tone="error" title="稀有商店读取失败" :description="error" icon="i-carbon-warning-alt">
      <NButton secondary @click="load">
        重新读取
      </NButton>
    </EmptyState>
    <EmptyState v-else-if="!rare?.goods.length" title="当前没有稀有种子" description="看一次广告刷新货架后再试" icon="i-carbon-flash" />
    <section v-else class="rare-grid" aria-live="polite">
      <article
        v-for="slot in rare.goods"
        :key="slot.index"
        class="rare-card"
        :class="{ 'is-unavailable': !slot.available }"
      >
        <div class="rare-card__visual">
          <CommerceItemImage :src="slot.reward.image" :alt="slot.reward.name" size="md" />
          <span class="rare-stock" :title="`剩余 ${slot.remaining} 颗`">×{{ slot.remaining }}</span>
          <span v-if="slot.discountText" class="rare-tag">{{ slot.discountText }}</span>
        </div>
        <div class="rare-card__main">
          <h3 class="rare-card__name" :title="slot.reward.name">
            {{ slot.reward.name }}
          </h3>
          <p class="rare-card__count">
            每份 ×1
            <span v-if="slot.totalLimit > 0" class="rare-card__limit">限购 {{ slot.boughtCount }}/{{ slot.totalLimit }}</span>
          </p>
          <p class="rare-card__status" :class="{ 'is-warn': !slot.available }">
            {{ slot.status === 'soldout' ? '已售罄' : slot.status === 'insufficient' ? '余额不足' : slot.status === 'unavailable' ? '暂不可购买' : slot.affordable === null ? '余额未确认' : '可购买' }}
          </p>
        </div>
        <div class="rare-card__buy">
          <div class="rare-price" :title="`单颗 ${slot.price.count.toLocaleString()} ${slot.price.name}`">
            <CommerceItemImage :src="slot.price.image" :alt="slot.price.name" size="sm" />
            <strong>{{ slotTotal(slot).toLocaleString() }}</strong>
          </div>
          <NButton
            size="small"
            :type="canBuy(slot) ? 'primary' : 'default'"
            :secondary="!canBuy(slot)"
            :disabled="!canBuy(slot)"
            :loading="rarePurchasingIndex === slot.index"
            @click="choose(slot)"
          >
            {{ soldOut(slot) ? '已售罄' : '购买' }}
          </NButton>
        </div>
      </article>
    </section>

    <NModal
      :show="refreshOpen"
      :auto-focus="false"
      :mask-closable="!rareRefreshing"
      :close-on-esc="!rareRefreshing"
      @update:show="show => refreshOpen = !!show"
    >
      <NCard
        class="rare-dialog"
        role="dialog"
        aria-modal="true"
        title="广告刷新"
        size="medium"
        :bordered="false"
        :closable="!rareRefreshing"
        @close="refreshOpen = false"
      >
        <p v-if="!rareRefreshing">本架还有未购买的稀有种子，刷新后将被替换。观看广告后刷新一架？服务端以广告平台回执判定观看完成，自动领取大概率失败。</p>
        <div v-else class="rare-dialog__playing">
          <span class="i-svg-spinners-90-ring-with-bg" />
          <p>正在提交广告奖励领取，请稍候…</p>
        </div>
        <template #footer>
          <div class="rare-dialog__actions">
            <NButton secondary :disabled="rareRefreshing" @click="refreshOpen = false">
              取消
            </NButton>
            <NButton type="primary" :loading="rareRefreshing" @click="confirmRefresh">
              {{ rareRefreshing ? '提交中…' : '看广告刷新' }}
            </NButton>
          </div>
        </template>
      </NCard>
    </NModal>

    <NModal
      :show="!!selected"
      :auto-focus="false"
      @update:show="show => { if (!show) selected = null }"
    >
      <NCard
        class="rare-dialog"
        role="dialog"
        aria-modal="true"
        title="购买稀有种子"
        size="medium"
        :bordered="false"
        :closable="true"
        @close="selected = null"
      >
        <template v-if="selected">
          <div class="rare-dialog__item">
            <CommerceItemImage :src="selected.reward.image" :alt="selected.reward.name" size="md" />
            <div>
              <strong>{{ selected.reward.name }}</strong>
              <p>每份 ×1（1 颗种子）· 单颗 {{ selected.price.name }} {{ selected.price.count.toLocaleString() }}<span v-if="selected.totalLimit > 0"> · 限购 {{ selected.boughtCount }}/{{ selected.totalLimit }}</span></p>
            </div>
          </div>
          <div class="rare-dialog__count">
            <span>购买数量</span>
            <div class="rare-stepper">
              <button type="button" aria-label="减少数量" :disabled="count <= 1" @click="count = Math.max(1, count - 1)">−</button>
              <input v-model.number="count" type="number" min="1" :max="maxCount" aria-label="购买数量">
              <button type="button" aria-label="增加数量" :disabled="count >= maxCount" @click="count = Math.min(maxCount, count + 1)">+</button>
              <button type="button" class="rare-stepper__max" :disabled="count >= maxCount" @click="count = maxCount">最大</button>
            </div>
          </div>
          <p class="rare-dialog__total">
            合计 {{ (selected.price.count * count).toLocaleString() }} {{ selected.price.name }}
            <span v-if="selected.price.balance !== null">· 余额 {{ selected.price.balance.toLocaleString() }}</span>
          </p>
        </template>
        <template #footer>
          <div class="rare-dialog__actions">
            <NButton secondary @click="selected = null">
              取消
            </NButton>
            <NButton type="primary" :loading="rarePurchasingIndex !== null" @click="confirmPurchase">
              确定购买
            </NButton>
          </div>
        </template>
      </NCard>
    </NModal>
  </div>
</template>

<style scoped>
.rare-shop {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 24px;
}

.rare-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.rare-hint {
  margin: 0;
  color: var(--ui-muted);
  font-size: 12px;
}

.shop-message {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border: 1px solid var(--ui-danger-soft);
  border-radius: var(--ui-radius-control);
  color: var(--ui-danger);
  font-size: 12px;
}

.shop-message.is-success {
  border-color: var(--ui-success-soft, var(--ui-border));
  color: var(--ui-success, var(--ui-ink));
}

.shop-message button {
  border: 0;
  color: inherit;
  background: transparent;
  cursor: pointer;
}

.shop-loading {
  display: grid;
  min-height: 240px;
  place-items: center;
  color: var(--ui-primary);
  font-size: 28px;
}

.rare-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
}

.rare-card {
  display: grid;
  min-width: 0;
  grid-template-columns: 66px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow: inset 0 1px 0 var(--glass-highlight), var(--ui-shadow-sm);
}

.rare-card.is-unavailable {
  opacity: 0.66;
}

.rare-card__visual {
  position: relative;
}

.rare-card__visual :deep(.item-image) {
  width: 66px;
  height: 66px;
  border: 0;
  border-radius: 16px;
  background: var(--ui-surface-soft);
}

.rare-tag {
  position: absolute;
  top: -6px;
  right: -6px;
  padding: 0 6px;
  border-radius: 6px;
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-size: 11px;
  font-weight: var(--fw-700);
}

.rare-stock {
  position: absolute;
  right: 2px;
  bottom: 2px;
  padding: 0 5px;
  border-radius: 6px;
  color: #fff;
  background: rgb(0 0 0 / 55%);
  font-size: 11px;
  font-weight: var(--fw-700);
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.rare-card__main {
  min-width: 0;
}

.rare-card__name {
  margin: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-650);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rare-card__count,
.rare-card__status {
  margin: 3px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
}

.rare-card__limit {
  margin-left: 8px;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}

.rare-card__status.is-warn {
  color: var(--ui-warning);
}

.rare-card__buy {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}

.rare-price {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}

.rare-price :deep(.item-image) {
  width: 20px;
  height: 20px;
  border: 0;
  background: transparent;
}

.rare-price strong {
  color: var(--ui-ink);
  font-size: 13px;
}

.rare-dialog {
  width: min(460px, 92vw);
}

.rare-dialog p {
  margin: 0;
  color: var(--ui-muted);
  font-size: 13px;
  line-height: 1.6;
}

.rare-dialog__item {
  display: flex;
  align-items: center;
  gap: 12px;
}

.rare-dialog__item strong {
  color: var(--ui-ink);
}

.rare-dialog__item p {
  margin-top: 4px;
}

.rare-dialog__count {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 16px;
  color: var(--ui-ink);
  font-size: 13px;
}

.rare-stepper {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  overflow: hidden;
}

.rare-stepper button {
  min-width: 34px;
  height: 32px;
  padding: 0 6px;
  border: 0;
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
  cursor: pointer;
}

.rare-stepper__max {
  border-left: 1px solid var(--ui-border) !important;
  color: var(--ui-primary) !important;
  font-size: 12px;
}

.rare-dialog__playing {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--ui-primary);
  font-size: 22px;
}

.rare-stepper button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.rare-stepper input {
  width: 54px;
  height: 32px;
  border: 0;
  outline: 0;
  color: var(--ui-ink);
  background: var(--ui-surface);
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.rare-dialog__total {
  margin-top: 12px !important;
  color: var(--ui-primary) !important;
  font-weight: var(--fw-600);
}

.rare-dialog__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
