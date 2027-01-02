import type { TrustCheckView } from '@/utils/restaurant-trust-check'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export type RestaurantSection = 'all' | 'overview' | 'activity' | 'opening' | 'battlePass' | 'tasks' | 'personal' | 'myTasks' | 'decor' | 'recipes' | 'warehouse' | 'work' | 'friends' | 'mall'

export interface RestaurantOfflineSettlement {
  offlineSeconds: number
  startedAtMs: number
  mainSoldCount: number
  sideSoldCount: number
  coin: number
  exp: number
  settledAtMs: number
}

export interface RestaurantState {
  exists?: boolean
  recipesLoaded?: boolean
  employLoaded?: boolean
  offlineSettlement?: Omit<RestaurantOfflineSettlement, 'settledAtMs'> | null
  lastOfflineSettlement?: RestaurantOfflineSettlement | null
  [key: string]: any
}

/**
 * 窄视图（如 personal / friends）不会拉取全量菜谱或雇佣上限。
 * 同一账号内切换视图时，保留已同步过的 recipes 与 employ.capacity/slots，避免概览 KPI 在刷新间隙闪现假数据。
 */
export function mergeRestaurantSnapshot(prev: RestaurantState | null, next: RestaurantState, view: RestaurantSection): RestaurantState {
  if (!prev || !next || next.exists === false || prev.exists === false)
    return next

  const merged: RestaurantState = { ...next }

  const nextHasRecipes = next.recipesLoaded === true
    || (next.recipesLoaded !== false && (view === 'overview' || view === 'recipes' || view === 'all' || (Array.isArray(next.recipes) && next.recipes.length > 0)))
  const prevHasRecipes = prev.recipesLoaded === true || (Array.isArray(prev.recipes) && prev.recipes.length > 0)
  if (!nextHasRecipes && prevHasRecipes) {
    merged.recipes = prev.recipes
    merged.recipesLoaded = true
  }

  const nextCapacity = Number(next.employ?.capacity || 0)
  const prevCapacity = Number(prev.employ?.capacity || 0)
  const nextHasEmploy = next.employLoaded === true
    || (next.employLoaded !== false && (view === 'overview' || view === 'work' || view === 'friends' || view === 'all' || nextCapacity > 0))
  const prevHasEmploy = prev.employLoaded === true || prevCapacity > 0
  if (!nextHasEmploy && prevHasEmploy && prev.employ) {
    merged.employ = {
      ...prev.employ,
      ...(next.employ || {}),
      capacity: prev.employ.capacity,
      slots: Array.isArray(prev.employ.slots) && prev.employ.slots.length > 0 ? prev.employ.slots : (next.employ?.slots || []),
    }
    merged.employLoaded = true
  }

  if (!next.staffAutoStatus && prev.staffAutoStatus)
    merged.staffAutoStatus = prev.staffAutoStatus
  if (!Array.isArray(next.staffCountdownWatches) && Array.isArray(prev.staffCountdownWatches))
    merged.staffCountdownWatches = prev.staffCountdownWatches

  return merged
}

export interface RestaurantOperationResult {
  status: 'confirmed' | 'skipped'
  snapshot?: RestaurantState | null
  notice?: string
  refreshRequired?: boolean
  sceneRestored?: boolean
  completed?: number
  costs?: Array<{ itemId: number, name: string, amount: number, amountText?: string, icon?: string }>
  rewards?: Array<{ itemId: number, name: string, amount: number, amountText?: string, icon?: string }>
  visit?: any
  layoutPreview?: any
  autoDecorPlan?: any
  previewResign?: any
  previewDismissStaff?: any
  trustCheck?: TrustCheckView | null
}

export const useRestaurantStore = defineStore('restaurant', () => {
  const state = ref<RestaurantState | null>(null)
  const loading = ref(false)
  const busy = ref(false)
  const error = ref('')
  const notice = ref('')
  const receivedAt = ref(0)
  const serverOffsetMs = ref(0)
  const visit = ref<any>(null)
  const layoutPreview = ref<any>(null)
  let owner = ''
  let generation = 0
  let lastView: RestaurantSection = 'overview'

  function syncServerClock(snapshot: RestaurantState | null | undefined) {
    const srv = Number(snapshot?.serverNowMs || 0)
    if (Number.isFinite(srv) && srv > 0)
      serverOffsetMs.value = srv - Date.now()
  }

  function current(id: string, version: number) {
    return id === owner && version === generation
      && String(localStorage.getItem('current_account_id') || '') === id
  }

  function reset(accountId = '') {
    generation++
    owner = accountId
    lastView = 'overview'
    state.value = null
    loading.value = false
    busy.value = false
    error.value = ''
    notice.value = ''
    serverOffsetMs.value = 0
    visit.value = null
    layoutPreview.value = null
  }

  async function load(accountId: string, view: RestaurantSection = 'overview') {
    if (!accountId)
      return
    if (owner !== accountId)
      reset(accountId)
    const version = ++generation
    lastView = view
    loading.value = true
    error.value = ''
    try {
      const response = await api.get('/api/restaurant', {
        params: { view },
        headers: { 'x-account-id': accountId },
        timeout: 45000,
        skipErrorToast: true,
      } as any)
      if (!response.data?.ok)
        throw new Error(response.data?.error || '餐厅数据读取失败')
      if (current(accountId, version)) {
        syncServerClock(response.data.data)
        state.value = mergeRestaurantSnapshot(state.value, response.data.data, view)
        receivedAt.value = Date.now()
        notice.value = ''
        if (view !== 'friends')
          visit.value = null
      }
    }
    catch (cause) {
      if (current(accountId, version))
        error.value = getApiErrorMessage(cause, '餐厅数据读取失败')
    }
    finally {
      if (current(accountId, version))
        loading.value = false
    }
  }

  async function reload(accountId: string) {
    await load(accountId, lastView)
  }

  async function operate(accountId: string, action: string, input: Record<string, unknown> = {}): Promise<RestaurantOperationResult | null> {
    if (!accountId || busy.value || loading.value || owner !== accountId)
      return null
    const version = generation
    busy.value = true
    error.value = ''
    notice.value = ''
    try {
      const response = await api.post(`/api/restaurant/${action}`, { ...input, view: lastView }, {
        headers: { 'x-account-id': accountId },
        timeout: 45000,
        skipErrorToast: true,
      } as any)
      if (!response.data?.ok)
        throw new Error(response.data?.error || '餐厅操作未完成')
      if (!current(accountId, version))
        return null
      const result: RestaurantOperationResult = response.data.data
      if (result.snapshot) {
        syncServerClock(result.snapshot)
        state.value = mergeRestaurantSnapshot(state.value, result.snapshot, lastView)
      }
      if (result.visit)
        visit.value = result.visit
      if (result.layoutPreview)
        layoutPreview.value = result.layoutPreview
      if (action === 'saveLayout')
        layoutPreview.value = null
      notice.value = result.notice || '操作完成'
      receivedAt.value = Date.now()
      return result
    }
    catch (cause) {
      if (current(accountId, version))
        error.value = getApiErrorMessage(cause, '餐厅操作未完成，请刷新核对')
      return null
    }
    finally {
      if (current(accountId, version))
        busy.value = false
    }
  }

  function clearVisit() {
    visit.value = null
  }

  function clearLayoutPreview() {
    layoutPreview.value = null
  }

  return { state, loading, busy, error, notice, receivedAt, serverOffsetMs, visit, layoutPreview, load, reload, operate, reset, clearVisit, clearLayoutPreview }
})