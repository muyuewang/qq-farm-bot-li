<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NCard } from 'naive-ui/es/card'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import RarityStars from '@/components/commerce/RarityStars.vue'
import ShopBuyDialog, { type BuyDialogItem } from '@/components/commerce/ShopBuyDialog.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useToastStore } from '@/stores/toast'
import { useAccountStore } from '@/stores/account'
import { useCommerceStore } from '@/stores/commerce'
import type { DecorItemDto, ShopDecorDto, ActivityDecorDto } from '@/stores/commerce'

const accountStore = useAccountStore()
const commerceStore = useCommerceStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { decor, decorLoading, equippingSkinId, purchasingGoodsId, error, notice } = storeToRefs(commerceStore)

const SLOT_NAMES: Record<number, string> = {
  1: '小屋', 2: '木牌', 3: '装饰', 4: '装饰', 5: '装饰', 6: '仓库', 7: '街道', 8: '其他',
}

const slots = computed(() => {
  const groups = decor.value?.slots || {}
  return Object.keys(groups)
    .map(Number)
    .sort((a, b) => a - b)
    .map(slot => ({ slot, label: SLOT_NAMES[slot] || `槽位 ${slot}`, items: groups[String(slot)] || [] }))
})

const shopDecor = computed(() => decor.value?.shopDecor || [])
const totalOwned = computed(() => decor.value?.owned?.length || 0)
const totalEquipped = computed(() => decor.value?.equipped?.length || 0)

// 活动限时获取：按活动来源分组（小程序同款），已拥有可装备、未拥有只读标注来源
const activityGroups = computed(() => decor.value?.activityGroups || {})
const activityTotal = computed(() => decor.value?.activityDecor?.length || 0)
const activityOwned = computed(() => (decor.value?.activityDecor || []).filter(d => d.owned).length)

async function equipActivity(item: ActivityDecorDto) {
  if (!item.owned || item.equipped) return
  await equip({ skinId: item.skinId, slotType: 0, name: item.name, image: item.image, rarity: item.rarity, rarityColor: item.rarityColor, isNew: false, equipped: false } as DecorItemDto)
}

const buyShow = ref(false)
const buyItem = ref<BuyDialogItem | null>(null)
function openBuy(g: ShopDecorDto) {
  buyItem.value = {
    key: `decor-${g.goodsId}`,
    name: g.name,
    image: g.image,
    rarity: g.rarity,
    rarityColor: g.rarityColor,
    price: g.price,
    currencyName: g.currency?.name || '金币',
    currencyImage: g.currency?.image || '',
    limitRemaining: g.limitCount ? Math.max(0, g.limitCount - g.bought) : null,
    owned: g.owned,
    singleOnly: true,
  }
  buyShow.value = true
}
async function confirmBuy(count: number) {
  const item = buyItem.value
  const id = String(currentAccountId.value || '')
  if (!item || !id) return
  const g = shopDecor.value.find(x => `decor-${x.goodsId}` === item.key)
  if (!g) return
  const ok = await commerceStore.buyShopGoods(id, 4, g, count)
  if (ok) { toast.success(`购买成功：${g.name}`); buyShow.value = false }
  else toast.error(error.value || '购买失败')
}

async function equip(item: DecorItemDto) {
  const id = String(currentAccountId.value || '')
  if (!id || item.equipped) return
  const ok = await commerceStore.equipDecor(id, item.skinId, item.slotType)
  if (ok) toast.success(`已装备：${item.name}`)
  else toast.error(error.value || '装备失败')
}

function load() {
  const id = String(currentAccountId.value || '')
  if (!id) return
  void commerceStore.fetchDecor(id)
}
watch(currentAccountId, load)
onMounted(load)
</script>

<template>
  <div class="decor-panel page-stack">
    <NCard size="small" class="decor-head">
      <div class="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <div class="text-base font-semibold">场景装扮</div>
          <div class="text-xs opacity-70 mt-1">
            已拥有 {{ totalOwned }} 件 · 已装备 {{ totalEquipped }} 件 · 点击装扮可切换装备 · 活动限时获取 {{ activityOwned }}/{{ activityTotal }} 件
          </div>
        </div>
        <NButton size="small" :loading="decorLoading" :disabled="!currentAccountId" @click="load">刷新</NButton>
      </div>
    </NCard>

    <div v-if="notice && !error" class="decor-notice">{{ notice }}</div>

    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="装扮按当前账号读取" icon="i-carbon-user-avatar" />
    <EmptyState v-else-if="error" title="场景装扮加载失败" :description="error" icon="i-carbon-warning" tone="error" />
    <EmptyState v-else-if="!decorLoading && slots.length === 0 && shopDecor.length === 0 && activityTotal === 0"
      title="暂无场景装扮" description="该账号还没有已拥有的场景装扮" icon="i-carbon-paint-brush" />

    <template v-else>
      <NCard v-for="group in slots" :key="group.slot" size="small" class="decor-slot">
        <template #header>
          <div class="flex items-center gap-2">
            <span class="font-semibold">{{ group.label }}</span>
            <span class="text-xs opacity-60">槽位 {{ group.slot }} · {{ group.items.length }} 件</span>
          </div>
        </template>
        <div class="decor-grid">
          <div v-for="item in group.items" :key="item.skinId" class="decor-item"
            :class="{ 'decor-item--equipped': item.equipped }" @click="equip(item)">
            <CommerceItemImage :src="item.image" :alt="item.name" size="lg" />
            <div class="decor-item__name" :title="item.name">{{ item.name }}</div>
            <RarityStars :rarity="item.rarity" :color="item.rarityColor" />
            <div class="decor-item__tag">
              <span v-if="item.equipped" class="equipped">✓ 已装备</span>
              <span v-else class="equip-btn" :class="{ 'is-busy': equippingSkinId === item.skinId }">
                {{ equippingSkinId === item.skinId ? '装备中…' : '点击装备' }}
              </span>
            </div>
          </div>
        </div>
      </NCard>

      <NCard v-if="shopDecor.length" size="small" class="decor-slot">
        <template #header>
          <div class="flex items-center gap-2">
            <span class="font-semibold">装扮商店</span>
            <span class="text-xs opacity-60">道具店在售场景装扮 · {{ shopDecor.length }} 件</span>
          </div>
        </template>
        <div class="decor-grid">
          <div v-for="g in shopDecor" :key="g.goodsId" class="decor-item" :class="{ 'decor-item--owned': g.owned }">
            <CommerceItemImage :src="g.image" :alt="g.name" size="lg" />
            <div class="decor-item__name" :title="g.name">{{ g.name }}</div>
            <RarityStars :rarity="g.rarity" :color="g.rarityColor" />
            <div class="decor-item__price">
              <CommerceItemImage :src="g.currency?.image || ''" :alt="g.currency?.name || '金币'" size="sm" />
              <span>{{ g.price.toLocaleString() }}</span>
              <del v-if="g.originalPrice">{{ g.originalPrice.toLocaleString() }}</del>
            </div>
            <div class="decor-item__tag">
              <span v-if="g.owned" class="owned">已拥有</span>
              <NButton v-else size="tiny" type="primary" :disabled="!g.unlocked || !!purchasingGoodsId"
                :loading="purchasingGoodsId === g.goodsId" @click="openBuy(g)">
                {{ g.unlocked ? '购买' : '未解锁' }}
              </NButton>
            </div>
          </div>
        </div>
      </NCard>

      <!-- 活动限时获取（小程序同款）：按活动来源分组，图标/品质/来源齐全 -->
      <NCard v-for="(items, source) in activityGroups" :key="source" size="small" class="decor-slot activity-slot">
        <template #header>
          <div class="flex items-center gap-2">
            <span class="font-semibold">活动限时获取 · {{ source }}</span>
            <span class="text-xs opacity-60">{{ items.length }} 件 · 已拥有 {{ items.filter(d => d.owned).length }} 件</span>
          </div>
        </template>
        <div class="decor-grid">
          <div v-for="d in items" :key="d.itemId" class="decor-item activity-item"
            :class="{ 'decor-item--equipped': d.equipped, 'decor-item--owned': d.owned && !d.equipped, 'activity-item--locked': !d.owned }"
            :title="d.desc">
            <CommerceItemImage :src="d.image" :alt="d.name" size="lg" />
            <div class="decor-item__name" :title="d.name">{{ d.name }}</div>
            <RarityStars :rarity="d.rarity" :color="d.rarityColor" />
            <div class="decor-item__tag">
              <span v-if="d.equipped" class="equipped">✓ 已装备</span>
              <span v-else-if="d.owned" class="equip-btn" :class="{ 'is-busy': equippingSkinId === d.skinId }" @click.stop="equipActivity(d)">
                {{ equippingSkinId === d.skinId ? '装备中…' : '点击装备' }}
              </span>
              <span v-else class="activity-badge">{{ d.acquire || '活动获取' }}</span>
            </div>
          </div>
        </div>
      </NCard>
    </template>

    <ShopBuyDialog v-model:show="buyShow" :item="buyItem" :pending="!!purchasingGoodsId" @confirm="confirmBuy" />
  </div>
</template>

<style scoped>
.decor-head { margin-bottom: 12px; }
.decor-notice { margin-bottom: 12px; padding: 8px 12px; border-radius: 8px; font-size: 12px; color: #2a9d4b; background: rgba(42,157,75,0.1); }
.decor-slot { margin-bottom: 12px; }
.decor-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 12px; }
.decor-item {
  display: flex; flex-direction: column; align-items: center; gap: 5px;
  padding: 10px 6px; border: 1px solid var(--ui-divider, rgba(128,128,128,0.2));
  border-radius: 10px; text-align: center; transition: border-color .15s, background .15s;
}
.decor-item--equipped { border-color: #e8801a; background: rgba(232,128,26,0.08); }
.decor-item--owned { border-color: #2a9d4b; }
.decor-item:not(.decor-item--equipped):hover { border-color: var(--ui-primary, #4a90d9); cursor: pointer; }
.decor-item__name { font-size: 12px; font-weight: 600; line-height: 1.3; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.decor-item__price { display: flex; align-items: center; gap: 3px; font-size: 12px; color: var(--ui-warning, #e0a33e); }
.decor-item__price del { font-size: 10px; opacity: 0.5; }
.decor-item__tag { font-size: 11px; min-height: 18px; }
.decor-item__tag .equipped { color: #e8801a; font-weight: 600; }
.decor-item__tag .equip-btn { color: var(--ui-primary, #4a90d9); }
.decor-item__tag .equip-btn.is-busy { opacity: 0.6; }
.decor-item__tag .owned { color: #2a9d4b; font-weight: 600; }
.activity-slot { border-left: 3px solid #b874d6; }
.activity-item { position: relative; }
.activity-item--locked { opacity: 0.66; }
.activity-item--locked .decor-item__name { color: var(--ui-ink-soft, inherit); }
.decor-item__tag .activity-badge {
  display: inline-block; padding: 1px 6px; border-radius: 8px;
  font-size: 10px; color: #fff; background: linear-gradient(135deg, #b874d6, #7d5bd0);
}
</style>
