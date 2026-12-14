<script setup lang="ts">
// 商店购买确认弹窗（本地补丁）：显示商品图标/品质/货币图标+价格/数量。
import { computed, ref, watch } from 'vue'
import { NButton } from 'naive-ui/es/button'
import { NModal } from 'naive-ui/es/modal'
import { NInputNumber } from 'naive-ui/es/input-number'
import CommerceItemImage from './CommerceItemImage.vue'
import RarityStars from './RarityStars.vue'

export interface BuyDialogItem {
  key: string
  name: string
  image: string
  rarity: number
  rarityColor: string
  price: number
  currencyName: string
  currencyImage: string
  limitRemaining: number | null
  owned: boolean
}

const props = defineProps<{
  show: boolean
  item: BuyDialogItem | null
  pending?: boolean
}>()
const emit = defineEmits<{
  'update:show': [value: boolean]
  confirm: [count: number]
}>()

const count = ref(1)
const maxCount = computed(() => {
  const limit = props.item?.limitRemaining
  return Math.max(1, Math.min(limit && limit > 0 ? limit : 999, 999))
})
watch(() => [props.show, props.item?.key], () => { count.value = 1 })
const total = computed(() => (props.item?.price || 0) * count.value)

function close() { if (!props.pending) emit('update:show', false) }
function confirm() { emit('confirm', Math.max(1, Math.min(maxCount.value, count.value))) }
</script>

<template>
  <NModal :show="show" preset="card" :title="`购买${item?.name || '商品'}`" class="buy-dialog" :bordered="false"
    :mask-closable="!pending" @update:show="(v: boolean) => { if (!v) close() }">
    <div v-if="item" class="buy-body">
      <div class="buy-item">
        <CommerceItemImage :src="item.image" :alt="item.name" size="lg" />
        <div class="buy-item__info">
          <div class="buy-item__name">{{ item.name }}</div>
          <RarityStars :rarity="item.rarity" :color="item.rarityColor" :size="13" />
          <div class="buy-item__owned" v-if="item.owned">已拥有</div>
        </div>
      </div>
      <div class="buy-line">
        <span>单价</span>
        <span class="buy-price">
          <CommerceItemImage :src="item.currencyImage" :alt="item.currencyName" size="sm" />
          <b>{{ item.price.toLocaleString() }}</b>
          <small>{{ item.currencyName }}</small>
        </span>
      </div>
      <div class="buy-line">
        <span>数量</span>
        <NInputNumber v-model:value="count" :min="1" :max="maxCount" size="small" :disabled="pending" />
      </div>
      <div class="buy-line buy-line--total">
        <span>合计</span>
        <span class="buy-price">
          <CommerceItemImage :src="item.currencyImage" :alt="item.currencyName" size="sm" />
          <b>{{ total.toLocaleString() }}</b>
          <small>{{ item.currencyName }}</small>
        </span>
      </div>
      <p class="buy-hint">价格与限购由游戏服务器最终复核，请勿重复点击。</p>
    </div>
    <template #footer>
      <div class="buy-foot">
        <NButton :disabled="pending" @click="close">取消</NButton>
        <NButton type="primary" :loading="pending" :disabled="pending" @click="confirm">确认购买</NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
:global(.buy-dialog) {
  width: min(420px, calc(100vw - 32px));
  max-width: calc(100vw - 32px);
}
.buy-body { display: flex; flex-direction: column; gap: 14px; }
.buy-item { display: flex; align-items: center; gap: 14px; padding-bottom: 12px; border-bottom: 1px solid var(--ui-divider, rgba(128,128,128,0.2)); }
.buy-item__info { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.buy-item__name { font-size: 15px; font-weight: 600; }
.buy-item__owned { font-size: 11px; color: #2a9d4b; }
.buy-line { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 13px; }
.buy-line--total { padding-top: 12px; border-top: 1px dashed var(--ui-border-strong, rgba(128,128,128,0.35)); }
.buy-price { display: inline-flex; align-items: center; gap: 5px; color: var(--ui-warning, #e0a33e); }
.buy-price b { font-size: 16px; font-variant-numeric: tabular-nums; }
.buy-price small { opacity: 0.65; }
.buy-hint { margin: 0; font-size: 11px; opacity: 0.6; }
.buy-foot { display: flex; justify-content: flex-end; gap: 10px; }
</style>
