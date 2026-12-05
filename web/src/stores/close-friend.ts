import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

/** 未知结构的通用 wire 字段，来自后端 describeWire 的展开结果。 */
export interface WireFieldDto {
  field: number
  type: 'varint' | 'string' | 'message' | 'bytes' | 'fixed32' | 'fixed64'
  value?: string | number
  hex?: string
  fields?: WireFieldDto[]
}

export interface WireEntryDto {
  index: number
  size: number
  hex: string
  fields: WireFieldDto[]
}

export interface CloseFriendListDto {
  count: number
  entries: WireEntryDto[]
  pageInfo: { hex: string, fields: WireFieldDto[] } | null
  rawHex: string
  /** 服务端返回 0 条时条目结构无从确认，前端要标注「结构待补」。 */
  structurePending: boolean
}

export interface WeeklyIntimacyDto {
  uid: string
  /** 本周期剩余可获额度（官方字段 f2，抓包 490 / 480） */
  remaining: number
  limit: number
  /** 已获 = limit - remaining */
  gained: number
  periodStart: number
  periodEnd: number
  flag: number
  raw: { hex: string, fields: WireFieldDto[] }
}

export interface CloseFriendOverviewDto {
  weeklyLimit: number
  weekly: WeeklyIntimacyDto | null
  weeklyError: string | null
  friends: CloseFriendListDto | null
  friendsError: string | null
  applications: CloseFriendListDto | null
  applicationsError: string | null
  interactions: CloseFriendListDto | null
  interactionsError: string | null
  fetchedAt: number
  cached: boolean
}

export const useCloseFriendStore = defineStore('close-friend', () => {
  const overview = ref<CloseFriendOverviewDto | null>(null)
  const loading = ref(false)
  const error = ref('')
  const accountId = ref('')
  let requestVersion = 0

  function reset() {
    overview.value = null
    error.value = ''
    loading.value = false
    accountId.value = ''
  }

  function isCurrent(version: number, id: string) {
    return version === requestVersion && accountId.value === id
  }

  async function fetchOverview(id: string, force = false) {
    const acc = String(id || '').trim()
    if (!acc) {
      reset()
      return
    }
    if (accountId.value !== acc)
      overview.value = null
    accountId.value = acc
    const version = ++requestVersion
    loading.value = true
    error.value = ''
    try {
      const response = await api.get('/api/close-friend', {
        headers: { 'x-account-id': acc },
        params: force ? { refresh: 'true' } : {},
        skipErrorToast: true,
        timeout: 20000,
      } as any)
      if (!isCurrent(version, acc))
        return
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '密友数据加载失败'))
      overview.value = response.data.data as CloseFriendOverviewDto
    }
    catch (cause: any) {
      if (!isCurrent(version, acc))
        return
      error.value = getApiErrorMessage(cause?.response?.data ?? cause, '密友数据加载失败')
    }
    finally {
      if (isCurrent(version, acc))
        loading.value = false
    }
  }

  return {
    overview,
    loading,
    error,
    fetchOverview,
    reset,
  }
})
