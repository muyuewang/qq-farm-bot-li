import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export interface CloseFriendAvatarFrameDto {
  frameId: number
  status: number
  equipped: number
  expireTime: number
}

export interface CloseFriendStatsDto {
  /** 密友天数 */
  days: number
  /** 摘取对方作物（颗） */
  stolenCrops: number
  /** 打理对方农场（次） */
  farmTended: number
  /** 道具互动（次） */
  itemInteractions: number
}

export interface CloseFriendDto {
  gid: string
  name: string
  avatarUrl: string
  level: number
  /** 关系类型：抓包确证 3 = 兄弟 */
  relationType: number
  /** 只有确证过的类型才有中文名，其它为空串 */
  relationTypeName: string
  /** 关系等级（界面「兄弟 2 级」）：服务端 f6 */
  relationLevel: number
  /** 已领取升级奖励到的等级（服务端 f10），小于 relationLevel 说明还有等级奖励可领 */
  claimedLevel?: number
  rewardClaimable?: boolean
  intimacy: number
  /** 距下一级还需的亲密度（1 级 100+400、2 级 540+330） */
  intimacyNext: number
  remark: string
  stats: CloseFriendStatsDto
  avatarFrames: CloseFriendAvatarFrameDto[]
}

export interface CloseFriendListDto {
  count: number
  friends: CloseFriendDto[]
  page: number
  total: number
  rawHex: string
}

export interface CloseFriendApplicationDto {
  gid: string
  name: string
  avatarUrl: string
  level: number
  relationType: number
  relationTypeName: string
  status: number
  unread: boolean
  createdAt: number
  avatarFrames: CloseFriendAvatarFrameDto[]
}

export interface CloseFriendApplicationListDto {
  count: number
  applications: CloseFriendApplicationDto[]
  unreadCount: number
  page: number
  total: number
  rawHex: string
}

export interface CloseFriendCandidateDto {
  gid: string
  name: string
  avatarUrl: string
  level: number
  intimacy: number
  avatarFrames: CloseFriendAvatarFrameDto[]
}

export interface CloseFriendCandidateListDto {
  count: number
  candidates: CloseFriendCandidateDto[]
  rawHex: string
}

export interface CloseFriendInteractionDto {
  gid: string
  name: string
  avatarUrl: string
  level: number
  relationType: number
  relationTypeName: string
  relationLevel: number
  intimacy: number
  eventType: number
  eventLabel: string
  createdAt: number
  avatarFrames: CloseFriendAvatarFrameDto[]
}

export interface CloseFriendInteractionListDto {
  count: number
  interactions: CloseFriendInteractionDto[]
  page: number
  unread: number
  rawHex: string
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
  rawHex: string
}

export interface CloseFriendOverviewDto {
  weeklyLimit: number
  weekly: WeeklyIntimacyDto | null
  weeklyError: string | null
  /** 每个密友各一份额度（额度按「密友 + 互动道具」维度查询） */
  weeklies: Array<WeeklyIntimacyDto & { gid: string }>
  /** weekly 属于哪个密友（额度按「密友 + 互动道具」维度查询，只在该密友行内展示） */
  weeklyGid: string
  friends: CloseFriendListDto | null
  friendsError: string | null
  applications: CloseFriendApplicationListDto | null
  applicationsError: string | null
  candidates: CloseFriendCandidateListDto | null
  candidatesError: string | null
  interactions: CloseFriendInteractionListDto | null
  interactionsError: string | null
  fetchedAt: number
  cached: boolean
}

export interface CloseFriendRelationOptionDto {
  type: number
  name: string
  /** 是否已确证（抓包或客户端配置表）；当前 4 种均为 true */
  verified: boolean
  /** 该关系最多可建立的人数（FriendIntimacyRelation.max_count） */
  maxCount?: number
  /** 建立关系所需最低亲密度（FriendIntimacyRelation.min_intimacy） */
  minIntimacy?: number
}

export interface CloseFriendRemarkGroupDto {
  relationType: number
  relationName: string
  options: string[]
}

/** 由服务端下发的「关系类型 / 称谓」选项，页面不再写死文案。 */
export interface CloseFriendOptionsDto {
  relations: CloseFriendRelationOptionDto[]
  remarks: CloseFriendRemarkGroupDto[]
}

export const useCloseFriendStore = defineStore('close-friend', () => {
  const overview = ref<CloseFriendOverviewDto | null>(null)
  const options = ref<CloseFriendOptionsDto | null>(null)
  const loading = ref(false)
  const error = ref('')
  const accountId = ref('')
  let requestVersion = 0
  let optionsInFlight: Promise<void> | null = null

  function reset() {
    overview.value = null
    error.value = ''
    loading.value = false
    accountId.value = ''
  }

  /** 选项是全局静态配置，取到一次就够；失败静默，页面用兜底文案。 */
  async function fetchOptions(): Promise<void> {
    if (options.value)
      return
    if (optionsInFlight)
      return optionsInFlight
    optionsInFlight = (async () => {
      try {
        const response = await api.get('/api/close-friend/options', {
          skipErrorToast: true,
          timeout: 8000,
        } as any)
        if (response.data?.ok)
          options.value = response.data.data as CloseFriendOptionsDto
      }
      catch {
        // 静默失败：接口异常时页面仍可用兜底选项渲染
      }
      finally {
        optionsInFlight = null
      }
    })()
    return optionsInFlight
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

  /** 写操作统一走这里：成功后强制刷新概览，失败抛给调用方弹 toast。 */
  async function mutate(url: string, body: Record<string, any>): Promise<void> {
    const acc = String(accountId.value || '').trim()
    if (!acc)
      throw new Error('当前没有选中的账号')
    const response = await api.post(url, body, {
      headers: { 'x-account-id': acc },
      skipErrorToast: true,
      timeout: 20000,
    } as any)
    if (!response.data?.ok)
      throw new Error(getApiErrorMessage(response.data, '密友操作失败'))
    await fetchOverview(acc, true)
  }

  function apply(gid: string, relationType: number) {
    return mutate('/api/close-friend/apply', { gid, relationType })
  }

  function accept(gid: string) {
    return mutate('/api/close-friend/accept', { gid })
  }

  function reject(gid: string) {
    return mutate('/api/close-friend/reject', { gid })
  }

  function dissolve(gid: string) {
    return mutate('/api/close-friend/dissolve', { gid })
  }

  function setRemark(gid: string, remark: string) {
    return mutate('/api/close-friend/remark', { gid, remark })
  }

  /**
   * 领取密友「亲密度等级提升」奖励。
   * level 必须传本次要领取的关系等级（2 级就传 2）：服务端按 (已领等级, 目标等级) 校验，
   * 固定发 1 级在 2 级以后一定失败（2026-12-11 抓包确认）。
   */
  function claimReward(gid: string, level = 1, claimedLevel?: number) {
    return mutate('/api/close-friend/claim-reward', { gid, level, claimedLevel })
  }

  /** 把互动记录标记已读（服务端按页标记，抓包 f1=1）。 */
  function markInteractionsViewed(page = 1) {
    return mutate('/api/close-friend/interactions/viewed', { page })
  }

  return {
    overview,
    options,
    loading,
    error,
    fetchOverview,
    fetchOptions,
    reset,
    apply,
    accept,
    reject,
    dissolve,
    setRemark,
    claimReward,
    markInteractionsViewed,
  }
})
