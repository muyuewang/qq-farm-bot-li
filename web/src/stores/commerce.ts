import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export interface CommerceItemDto {
  id: number
  count: number
  name: string
  image: string
  rarity: number
}

export interface PurchaseLimitDto {
  type: number
  bought: number
  max: number
  remaining: number | null
}

export interface MallGoodsDto {
  id: number
  name: string
  type: number
  rewards: CommerceItemDto[]
  price: CommerceItemDto & { balance: number | null }
  originalPrice?: number | null
  isFree: boolean
  limit: PurchaseLimitDto | null
  isLimited: boolean
  discountText: string
  isDiscounted: boolean
  discountEndTime: number
  available: boolean
  purchasable: boolean
  purchaseStatus?: 'available' | 'sold_out' | 'owned' | 'ad_required' | 'share_required' | 'svip_required' | 'unavailable'
  unavailableReason?: string
}

export interface MallCatalogDto {
  shopId?: number
  membership?: { isSvip: boolean, remainingDays: number } | null
  slotType: number
  subSlotType: number
  serverTime: number
  refreshCountdown: number
  currencies: Array<CommerceItemDto & { balanceKnown: boolean }>
  goods: MallGoodsDto[]
}

export interface RareShopSlotDto {
  index: number
  /** 每次购买固定 1 颗种子（reward.count 恒为 1） */
  reward: CommerceItemDto
  /** price.count 是单颗单价 */
  price: CommerceItemDto & { balance: number | null }
  /** 这一格剩余可买颗数（官方字段 item_count，买完为 0） */
  remaining: number
  /** 这一格限购总颗数（官方字段 bought_count） */
  totalLimit: number
  /** 已买颗数 = totalLimit - remaining */
  boughtCount: number
  discountText: string
  isDiscounted: boolean
  status: 'available' | 'insufficient' | 'soldout' | 'unavailable'
  available: boolean
  affordable: boolean | null
}

export interface RareShopDto {
  shopId: number
  serverTime: number
  nextRefreshTime: number
  adUnitId: number
  adRemaining: number
  currencies: Array<CommerceItemDto & { balanceKnown: boolean }>
  refreshOptions: Array<{ id: number, count: number, costId: number, costCount: number }>
  goods: RareShopSlotDto[]
}

export interface MysteryShopDto {
  active: boolean
  serverTime: number
  activeTime?: number
  expireTime?: number
  npc: null | {
    id: number
    reward: CommerceItemDto
    price: CommerceItemDto & { balance: number | null }
    originalPrice: number
    unitPrice: number
    unitOriginalPrice: number
    discountPercent: number
  }
}

/** 场景装扮（本地补丁） */
/** 货币（本地补丁）：price_id -> 名称/图标 */
export interface CurrencyDto {
  id: number
  name: string
  image: string
}
/** 品质（本地补丁）：rarity 1-5 + 十六进制颜色 */
export interface RarityDto {
  rarity: number
  rarityColor: string
}

export interface DecorItemDto extends RarityDto {
  skinId: number
  slotType: number
  name: string
  image: string
  isNew: boolean
  equipped: boolean
}
/** 道具店里可购买的场景装扮（本地补丁） */
export interface ShopDecorDto extends RarityDto {
  goodsId: number
  itemId: number
  skinId: number
  slotType: number
  name: string
  image: string
  priceId: number
  currency: CurrencyDto | null
  price: number
  originalPrice: number
  bought: number
  owned: boolean
  unlocked: boolean
  limitCount: number
  conds: Array<{ type: string, params: string }>
}
/** 活动限时获取的装扮（本地补丁）：来自 ItemInfo 静态配置，带活动来源与拥有状态 */
export interface ActivityDecorDto extends RarityDto {
  itemId: number
  skinId: number
  name: string
  image: string
  source: string
  acquire: string
  activityOnly: boolean
  owned: boolean
  equipped: boolean
  onSale: boolean
  desc: string
}
export interface DecorStateDto {
  owned: DecorItemDto[]
  equipped: Array<{ slotType: number, skinId: number }>
  slots: Record<string, DecorItemDto[]>
  shopDecor: ShopDecorDto[]
  activityDecor: ActivityDecorDto[]
  activityGroups: Record<string, ActivityDecorDto[]>
}

/** 宠物商店商品（本地补丁） */
export interface PetShopGoodsDto extends RarityDto {
  id: number
  itemId: number
  name: string
  image: string
  type: number
  priceId: number
  currency: CurrencyDto | null
  price: number
  originalPrice: number
  bought: number
  owned: boolean
  unlocked: boolean
  limitCount: number
  itemCount: number
  conds: Array<{ type: number, param: number }>
  showConds: Array<{ type: string, params: string }>
}
/** 活动限时获取的宠物/时装（本地补丁） */
export interface ActivityPetDto extends RarityDto {
  itemId: number
  kind: 'dog' | 'skin'
  name: string
  image: string
  source: string
  acquire: string
  activityOnly: boolean
  desc: string
}
export interface PetShopDto {
  shopId: number
  goods: PetShopGoodsDto[]
  dogs: PetShopGoodsDto[]
  skins: PetShopGoodsDto[]
  foods: PetShopGoodsDto[]
  activityPets: ActivityPetDto[]
}

/** 宠物装扮（只含装扮/时装，服务端已剔除犬只与食物） */
export interface PetDecorDto {
  skins: PetShopGoodsDto[]
  fashion: ActivityPetDto[]
}

/** 购买/装备写操作结果（本地补丁） */
export interface BuyResultDto {
  goodsId: number
  count: number
  getItems: Array<{ id: number, count: number, name: string, image: string }>
  costItems: Array<{ id: number, count: number, name: string }>
}
export interface EquipResultDto {
  equipped: Array<{ slotType: number, skinId: number }>
}

export const useCommerceStore = defineStore('commerce', () => {
  const mall = ref<MallCatalogDto | null>(null)
  const mystery = ref<MysteryShopDto | null>(null)
  const rare = ref<RareShopDto | null>(null)
  const decor = ref<DecorStateDto | null>(null)
  const petShop = ref<PetShopDto | null>(null)
  const petDecor = ref<PetDecorDto | null>(null)
  const mallLoading = ref(false)
  const mysteryLoading = ref(false)
  const rareLoading = ref(false)
  const decorLoading = ref(false)
  const petShopLoading = ref(false)
  const petDecorLoading = ref(false)
  const equippingSkinId = ref<number | null>(null)
  const rareRefreshing = ref(false)
  const rarePurchasingIndex = ref<number | null>(null)
  const mysteryPurchasing = ref(false)
  const purchasingGoodsId = ref<number | null>(null)
  const error = ref('')
  const notice = ref('')
  let requestVersion = 0
  let mallAccountId = ''
  let mysteryAccountId = ''
  let rareAccountId = ''

  function isCurrent(version: number, accountId: string) {
    return version === requestVersion && String(localStorage.getItem('current_account_id') || '') === accountId
  }

  function clearMessages() {
    error.value = ''
    notice.value = ''
  }

  function reset() {
    requestVersion++
    mall.value = null
    mystery.value = null
    rare.value = null
    decor.value = null
    petShop.value = null
    petDecor.value = null
    decorLoading.value = false
    petShopLoading.value = false
    petDecorLoading.value = false
    equippingSkinId.value = null
    mallAccountId = ''
    mysteryAccountId = ''
    rareAccountId = ''
    mallLoading.value = false
    mysteryLoading.value = false
    rareLoading.value = false
    rareRefreshing.value = false
    rarePurchasingIndex.value = null
    purchasingGoodsId.value = null
    mysteryPurchasing.value = false
    clearMessages()
  }

  async function mergeDiamondBalance(accountId: string, catalog: MallCatalogDto) {
    const diamond = catalog.currencies.find(currency => currency.id === 1004)
    if (!diamond)
      return

    try {
      const response = await api.get('/api/diamond', {
        headers: { 'x-account-id': accountId },
        skipErrorToast: true,
      } as any)
      if (!response.data?.ok)
        return
      const balance = Number(response.data.data?.diamond)
      if (!Number.isFinite(balance) || balance < 0)
        return

      catalog.currencies = catalog.currencies.map(currency => currency.id === 1004
        ? { ...currency, count: balance, balanceKnown: true }
        : currency)
      catalog.goods = catalog.goods.map(goods => goods.price.id === 1004
        ? { ...goods, price: { ...goods.price, balance } }
        : goods)
    }
    catch {
      // Keep the catalog usable if the optional balance refresh is unavailable.
    }
  }

  async function fetchMall(accountId: string, slotType = 1, propsShop = false) {
    const id = String(accountId || '').trim()
    if (!id) {
      reset()
      return
    }
    const version = ++requestVersion
    if (mallAccountId !== id || mall.value?.slotType !== slotType || !!mall.value?.shopId !== propsShop)
      mall.value = null
    mallAccountId = id
    mallLoading.value = true
    mysteryLoading.value = false
    clearMessages()
    try {
      const response = await api.get(propsShop ? '/api/props-shop' : '/api/game-mall', {
        headers: { 'x-account-id': id },
        params: propsShop ? undefined : { slotType, subSlotType: 1 },
        skipErrorToast: true,
      } as any)
      if (!isCurrent(version, id))
        return
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '商城加载失败'))
      const catalog = response.data.data as MallCatalogDto
      await mergeDiamondBalance(id, catalog)
      if (!isCurrent(version, id))
        return
      mall.value = catalog
    }
    catch (cause: any) {
      if (!isCurrent(version, id))
        return
      error.value = getApiErrorMessage(cause, '商城加载失败')
    }
    finally {
      if (isCurrent(version, id))
        mallLoading.value = false
    }
  }

  async function purchaseMall(accountId: string, goods: MallGoodsDto, count: number) {
    const id = String(accountId || '').trim()
    if (!id || purchasingGoodsId.value !== null)
      return false
    const slotType = mall.value?.slotType || 1
    const propsShop = mall.value?.shopId === 4
    const version = requestVersion
    purchasingGoodsId.value = goods.id
    clearMessages()
    try {
      const response = await api.post(propsShop ? '/api/props-shop/purchase' : '/api/game-mall/purchase', {
        goodsId: goods.id,
        expectedPrice: { id: goods.price.id, count: goods.price.count, rewards: goods.rewards.map(item => ({ id: item.id, count: item.count })) },
        ...(propsShop ? { expectedOffer: { price: { id: goods.price.id, count: goods.price.count }, rewards: goods.rewards.map(item => ({ id: item.id, count: item.count })) } } : {}),
        slotType,
        count,
      }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '购买失败'))
      if (String(localStorage.getItem('current_account_id') || '') !== id)
        return false
      const catalog = response.data.data.catalog as MallCatalogDto | null
      if (catalog)
        await mergeDiamondBalance(id, catalog)
      if (String(localStorage.getItem('current_account_id') || '') !== id)
        return false
      if (version === requestVersion)
        mall.value = catalog
      const rewards = (response.data.data.purchase?.rewards || [])
        .map((item: CommerceItemDto) => `${item.name} x${item.count}`)
        .join('、')
      notice.value = (rewards ? `购买成功：${rewards}` : '购买成功') + (!catalog ? '；请刷新商城确认最新状态' : '')
      return true
    }
    catch (cause: any) {
      if (String(localStorage.getItem('current_account_id') || '') === id)
        error.value = getApiErrorMessage(cause, '购买失败')
      return false
    }
    finally {
      purchasingGoodsId.value = null
    }
  }

  async function fetchMystery(accountId: string) {
    const id = String(accountId || '').trim()
    if (!id) {
      reset()
      return
    }
    const version = ++requestVersion
    if (mysteryAccountId !== id)
      mystery.value = null
    mysteryAccountId = id
    mysteryLoading.value = true
    mallLoading.value = false
    clearMessages()
    try {
      const response = await api.get('/api/mystery-shop', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent(version, id))
        return
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '神秘商人加载失败'))
      mystery.value = response.data.data
    }
    catch (cause: any) {
      if (!isCurrent(version, id))
        return
      error.value = getApiErrorMessage(cause, '神秘商人加载失败')
    }
    finally {
      if (isCurrent(version, id))
        mysteryLoading.value = false
    }
  }

  async function purchaseMystery(accountId: string, npcId: number) {
    const id = String(accountId || '').trim()
    if (!id || mysteryPurchasing.value)
      return false
    mysteryPurchasing.value = true
    clearMessages()
    try {
      const response = await api.post('/api/mystery-shop/purchase', { npcId }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '购买失败'))
      if (String(localStorage.getItem('current_account_id') || '') !== id)
        return false
      mystery.value = response.data.data.shop
      const purchase = response.data.data.purchase as { reward?: CommerceItemDto, price?: CommerceItemDto } | undefined
      const reward = purchase?.reward
      const price = purchase?.price
      if (reward && price)
        notice.value = `购买成功：获得 ${reward.name} x${reward.count}，花费 ${price.count.toLocaleString()} ${price.name}`
      else if (reward)
        notice.value = `购买成功：获得 ${reward.name} x${reward.count}`
      else
        notice.value = '购买成功'
      return true
    }
    catch (cause: any) {
      if (String(localStorage.getItem('current_account_id') || '') === id)
        error.value = getApiErrorMessage(cause, '购买失败')
      return false
    }
    finally {
      mysteryPurchasing.value = false
    }
  }

  async function fetchDecor(accountId: string) {
    const id = String(accountId || '').trim()
    if (!id) return
    const version = ++requestVersion
    decorLoading.value = true
    clearMessages()
    try {
      const response = await api.get('/api/decor-state', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent(version, id)) return
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '场景装扮加载失败'))
      decor.value = response.data.data
    }
    catch (cause: any) {
      if (!isCurrent(version, id)) return
      error.value = getApiErrorMessage(cause, '场景装扮加载失败')
    }
    finally {
      if (isCurrent(version, id)) decorLoading.value = false
    }
  }

  async function fetchPetShop(accountId: string) {
    const id = String(accountId || '').trim()
    if (!id) return
    const version = ++requestVersion
    petShopLoading.value = true
    clearMessages()
    try {
      const response = await api.get('/api/pet-shop', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent(version, id)) return
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '宠物商店加载失败'))
      petShop.value = response.data.data
    }
    catch (cause: any) {
      if (!isCurrent(version, id)) return
      error.value = getApiErrorMessage(cause, '宠物商店加载失败')
    }
    finally {
      if (isCurrent(version, id))
        petShopLoading.value = false
    }
  }

  async function fetchPetDecor(accountId: string) {
    const id = String(accountId || '').trim()
    if (!id) return
    const version = ++requestVersion
    petDecorLoading.value = true
    clearMessages()
    try {
      const response = await api.get('/api/pet-decor', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent(version, id)) return
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '宠物装扮加载失败'))
      petDecor.value = response.data.data
    }
    catch (cause: any) {
      if (!isCurrent(version, id)) return
      error.value = getApiErrorMessage(cause, '宠物装扮加载失败')
    }
    finally {
      if (isCurrent(version, id))
        petDecorLoading.value = false
    }
  }

  /** 装备/切换场景装扮（本地补丁） */
  async function equipDecor(accountId: string, skinId: number, slotType: number): Promise<boolean> {
    const id = String(accountId || '').trim()
    if (!id || String(localStorage.getItem('current_account_id') || '') !== id)
      return false
    error.value = ''
    equippingSkinId.value = skinId
    try {
      const response = await api.post('/api/decor-equip', { skinId, slotType }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (String(localStorage.getItem('current_account_id') || '') !== id)
        return false
      if (!response.data?.ok) throw new Error(getApiErrorMessage(response.data, '装备失败'))
      notice.value = '装扮已装备'
      await fetchDecor(id)
      return true
    } catch (cause: any) {
      if (String(localStorage.getItem('current_account_id') || '') === id)
        error.value = getApiErrorMessage(cause, '装备失败')
      return false
    } finally {
      equippingSkinId.value = null
    }
  }

  /** 购买宠物店/装扮商品（本地补丁） */
  async function buyShopGoods(accountId: string, shopId: number, goods: PetShopGoodsDto | ShopDecorDto, count: number): Promise<boolean> {
    const id = String(accountId || '').trim()
    if (!id || String(localStorage.getItem('current_account_id') || '') !== id)
      return false
    error.value = ''
    purchasingGoodsId.value = 'goodsId' in goods ? goods.goodsId : goods.id
    try {
      const response = await api.post('/api/shop-buy', {
        shopId,
        goodsId: 'goodsId' in goods ? goods.goodsId : goods.id,
        price: goods.price,
        count,
      }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (String(localStorage.getItem('current_account_id') || '') !== id)
        return false
      if (!response.data?.ok) throw new Error(getApiErrorMessage(response.data, '购买失败'))
      const result = response.data.data as BuyResultDto
      const gained = result.getItems?.map(item => `${item.name} x${item.count}`).join('、') || '商品'
      notice.value = `购买成功：${gained}`
      if (shopId === 3) {
        await fetchPetShop(id)
        await fetchPetDecor(id)
      } else await fetchDecor(id)
      return true
    } catch (cause: any) {
      if (String(localStorage.getItem('current_account_id') || '') === id)
        error.value = getApiErrorMessage(cause, '购买失败')
      return false
    } finally {
      purchasingGoodsId.value = null
    }
  }

  async function fetchRare(accountId: string) {
    const id = String(accountId || '').trim()
    if (!id) {
      reset()
      return
    }
    const version = ++requestVersion
    if (rareAccountId !== id)
      rare.value = null
    rareAccountId = id
    rareLoading.value = true
    mallLoading.value = false
    mysteryLoading.value = false
    clearMessages()
    try {
      const response = await api.get('/api/rare-shop', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent(version, id))
        return
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '稀有商店加载失败'))
      rare.value = response.data.data
    }
    catch (cause: any) {
      if (!isCurrent(version, id))
        return
      error.value = getApiErrorMessage(cause, '稀有商店加载失败')
    }
    finally {
      if (isCurrent(version, id))
        rareLoading.value = false
    }
  }

  async function refreshRare(accountId: string) {
    const id = String(accountId || '').trim()
    if (!id || rareRefreshing.value)
      return false
    const version = ++requestVersion
    rareRefreshing.value = true
    rareAccountId = id
    clearMessages()
    try {
      const response = await api.post('/api/rare-shop/refresh', {}, {
        headers: { 'x-account-id': id },
        // 服务端会轮询 10 秒等换架 + 多次 RefreshShopInfo，默认 10 秒必然先超时，
        // 用户只能看到 "timeout of 10000ms exceeded"，真实结论被吞掉。
        timeout: 30000,
        skipErrorToast: true,
      } as any)
      if (!isCurrent(version, id))
        return false
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '广告刷新失败'))
      rare.value = response.data.data
      notice.value = '已看完广告，稀有货架已刷新'
      return true
    }
    catch (cause: any) {
      if (isCurrent(version, id))
        error.value = getApiErrorMessage(cause, '广告刷新失败')
      return false
    }
    finally {
      rareRefreshing.value = false
    }
  }

  async function purchaseRare(accountId: string, slot: RareShopSlotDto, count: number) {
    const id = String(accountId || '').trim()
    if (!id || rarePurchasingIndex.value !== null)
      return false
    rarePurchasingIndex.value = slot.index
    clearMessages()
    try {
      const response = await api.post('/api/rare-shop/purchase', {
        index: slot.index,
        count,
        expected: { itemId: slot.reward.id, priceId: slot.price.id, price: slot.price.count },
      }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (String(localStorage.getItem('current_account_id') || '') !== id)
        return false
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '购买失败'))
      const data = response.data.data
      const catalog = data.catalog as RareShopDto | null
      if (catalog)
        rare.value = catalog
      else
        await fetchRare(id)
      const reward = data.purchase?.reward as CommerceItemDto | undefined
      notice.value = reward
        ? `购买成功：${reward.name} x${reward.count}`
        : '购买成功'
      return true
    }
    catch (cause: any) {
      if (String(localStorage.getItem('current_account_id') || '') === id)
        error.value = getApiErrorMessage(cause, '购买失败')
      return false
    }
    finally {
      rarePurchasingIndex.value = null
    }
  }

  return {
    mall,
    mystery,
    rare,
    decor,
    petShop,
    petDecor,
    mallLoading,
    mysteryLoading,
    rareLoading,
    decorLoading,
    petShopLoading,
    petDecorLoading,
    equippingSkinId,
    rareRefreshing,
    rarePurchasingIndex,
    mysteryPurchasing,
    purchasingGoodsId,
    error,
    notice,
    reset,
    clearMessages,
    fetchMall,
    purchaseMall,
    fetchMystery,
    purchaseMystery,
    fetchRare,
    refreshRare,
    purchaseRare,
    fetchDecor,
    fetchPetShop,
    fetchPetDecor,
    equipDecor,
    buyShopGoods,
  }
})
