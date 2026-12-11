import type { Socket } from 'socket.io-client'
import { useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { io } from 'socket.io-client'
import { computed, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { LOG_CACHE_LIMIT } from '@/constants/log-filters'
import { useAccountStore } from '@/stores/account'
import { appendLogs, replaceLogs } from '@/utils/log-buffer'

// Define interfaces for better type checking
interface DailyGift {
  key: string
  label: string
  enabled?: boolean
  doneToday: boolean
  lastAt?: number
  completedCount?: number
  totalCount?: number
  tasks?: any[]
  currentTask?: any | null
  mode?: 'check_only' | 'auto_claim'
  checkedToday?: boolean
  checkStatus?: 'unchecked' | 'entry_available' | 'entry_unavailable' | 'already_claimed' | 'check_failed'
  canShare?: boolean | null
  isVip?: boolean | null
  hasGift?: boolean | null
  canClaim?: boolean | null
  result?: string
  lastError?: string
  scheduledHour?: number
  nextAt?: number
}

interface DailyGiftsResponse {
  date: string
  timeZone?: string
  growth: DailyGift
  gifts: DailyGift[]
  ranch?: { unlocked: boolean, gifts: Array<Partial<DailyGift> & { key: string }> }
}

export const useStatusStore = defineStore('status', () => {
  const accountStore = useAccountStore()
  const status = ref<any>(null)
  const logs = ref<any[]>([])
  const dailyGifts = ref<DailyGiftsResponse | null>(null)
  const dailyGiftsLoading = ref(false)
  const dailyGiftsError = ref('')
  let dailyGiftsSequence = 0
  const diamondBalance = ref(0)
  const loading = ref(false)
  const error = ref('')
  const realtimeConnected = ref(false)
  const realtimeReconnecting = ref(false)
  const realtimeReconnectCount = ref(0)
  const serverWebBuildId = ref('')
  const realtimeLogsEnabled = ref(true)
  const currentRealtimeAccountId = ref('')
  const tokenRef = useStorage('admin_token', '')

  const currentAccountConnected = computed(() => {
    const accountId = String(accountStore.currentAccountId || '')
    return !!accountId
      && String(status.value?.accountId || '') === accountId
      && !!status.value?.connection?.connected
  })

  let socket: Socket | null = null
  let hasRealtimeConnected = false
  let reconnectDelayTimer: ReturnType<typeof setTimeout> | null = null
  let statusRequestSequence = 0
  let diamondRequestSequence = 0

  function normalizeStatusPayload(input: any) {
    return (input && typeof input === 'object') ? { ...input } : {}
  }

  function normalizeLogEntry(input: any) {
    const entry = (input && typeof input === 'object') ? { ...input } : {}
    const ts = Number(entry.ts) || Date.parse(String(entry.time || '')) || Date.now()
    return {
      ...entry,
      ts,
      time: entry.time || new Date(ts).toISOString().replace('T', ' ').slice(0, 19),
    }
  }

  // 一帧内到达的日志合并成一次写入：数组引用不变，RunLogPanel 的 allLogs /
  // logGroups 两个 computed 每帧最多重算一次，而不是每来一条重算一次。
  const LOG_FLUSH_INTERVAL_MS = 16
  const LOG_PENDING_LIMIT = LOG_CACHE_LIMIT * 2

  let pendingLogs: any[] = []
  let logFlushTimer: ReturnType<typeof setTimeout> | null = null

  function clearLogFlushTimer() {
    if (logFlushTimer) {
      clearTimeout(logFlushTimer)
      logFlushTimer = null
    }
  }

  function dropPendingLogs() {
    pendingLogs = []
    clearLogFlushTimer()
  }

  function flushPendingLogs() {
    clearLogFlushTimer()
    if (pendingLogs.length === 0)
      return
    const batch = pendingLogs
    pendingLogs = []
    const normalized = new Array(batch.length)
    for (let i = 0; i < batch.length; i++)
      normalized[i] = normalizeLogEntry(batch[i])
    appendLogs(logs.value, normalized, LOG_CACHE_LIMIT)
  }

  function queueRealtimeLogs(entries: readonly any[] | null | undefined) {
    if (!entries || entries.length === 0)
      return
    for (let i = 0; i < entries.length; i++)
      pendingLogs.push(entries[i])
    // 极端情况下（长时间不刷新页面、后台标签页被节流）别让待处理队列无限涨。
    if (pendingLogs.length > LOG_PENDING_LIMIT)
      pendingLogs.splice(0, pendingLogs.length - LOG_PENDING_LIMIT)
    if (!logFlushTimer)
      logFlushTimer = setTimeout(flushPendingLogs, LOG_FLUSH_INTERVAL_MS)
  }

  function pushRealtimeLog(entry: any) {
    queueRealtimeLogs([entry])
  }

  function handleRealtimeStatus(payload: any) {
    const body = (payload && typeof payload === 'object') ? payload : {}
    const accountId = String(body.accountId || '')
    if (currentRealtimeAccountId.value && accountId !== currentRealtimeAccountId.value)
      return
    if (body.status && typeof body.status === 'object') {
      statusRequestSequence++
      loading.value = false
      status.value = normalizeStatusPayload(body.status)
      error.value = ''
    }
  }

  function handleRealtimeLog(payload: any) {
    if (!realtimeLogsEnabled.value)
      return
    pushRealtimeLog(payload)
  }

  function handleRealtimeLogBatch(payload: any) {
    if (!realtimeLogsEnabled.value)
      return
    const body = (payload && typeof payload === 'object') ? payload : {}
    const list = Array.isArray(body.logs) ? body.logs : []
    queueRealtimeLogs(list)
  }

  function handleRealtimeLogsSnapshot(payload: any) {
    // 筛选启用时实时日志已暂停，全量快照会把筛选结果覆盖回全量日志，
    // 导致列表在「筛选结果」和「全部日志」之间来回跳。
    if (!realtimeLogsEnabled.value)
      return
    const body = (payload && typeof payload === 'object') ? payload : {}
    const list = Array.isArray(body.logs) ? body.logs : []
    // 快照是整表替换：先丢掉还没刷出去的增量，再去覆盖，避免新旧混排。
    dropPendingLogs()
    const normalized = new Array(list.length)
    for (let i = 0; i < list.length; i++)
      normalized[i] = normalizeLogEntry(list[i])
    replaceLogs(logs.value, normalized, LOG_CACHE_LIMIT)
  }

  function clearReconnectDelayTimer() {
    if (reconnectDelayTimer) {
      clearTimeout(reconnectDelayTimer)
      reconnectDelayTimer = null
    }
  }

  function handleReconnectAttempt() {
    if (!hasRealtimeConnected)
      return
    clearReconnectDelayTimer()
    realtimeReconnecting.value = true
  }

  function ensureRealtimeSocket() {
    if (socket)
      return socket

    socket = io('/', {
      path: '/socket.io',
      autoConnect: false,
      transports: ['websocket'],
      auth: {
        token: tokenRef.value,
      },
    })

    socket.on('connect', () => {
      clearReconnectDelayTimer()
      const wasConnected = hasRealtimeConnected
      hasRealtimeConnected = true
      if (wasConnected && !realtimeConnected.value)
        realtimeReconnectCount.value++
      realtimeConnected.value = true
      realtimeReconnecting.value = false
      if (currentRealtimeAccountId.value) {
        socket?.emit('subscribe', { accountId: currentRealtimeAccountId.value })
      }
      else {
        socket?.emit('subscribe', { accountId: 'all' })
      }
    })

    socket.on('ready', (payload: any) => {
      const id = String(payload?.webBuildId || '').trim()
      if (id)
        serverWebBuildId.value = id
    })

    socket.on('panel:version', (payload: any) => {
      const id = String(payload?.webBuildId || '').trim()
      if (id)
        serverWebBuildId.value = id
    })

    socket.on('disconnect', (reason: any) => {
      realtimeConnected.value = false
      if (hasRealtimeConnected && String(reason || '') !== 'io client disconnect' && !reconnectDelayTimer && !realtimeReconnecting.value) {
        reconnectDelayTimer = setTimeout(() => {
          reconnectDelayTimer = null
          if (!realtimeConnected.value && hasRealtimeConnected)
            realtimeReconnecting.value = true
        }, 600)
      }
    })

    socket.on('connect_error', (err) => {
      realtimeConnected.value = false
      if (hasRealtimeConnected && String(err?.message || '') !== 'Unauthorized') {
        clearReconnectDelayTimer()
        realtimeReconnecting.value = true
      }
      console.error('[realtime] 连接失败:', err.message)
    })

    socket.on('status:update', handleRealtimeStatus)
    socket.on('log:new', handleRealtimeLog)
    socket.on('log:batch', handleRealtimeLogBatch)
    socket.on('logs:snapshot', handleRealtimeLogsSnapshot)
    ;(socket.io as any)?.on?.('reconnect_attempt', handleReconnectAttempt)
    return socket
  }

  function connectRealtime(accountId: string) {
    const nextAccountId = String(accountId || '').trim()
    const accountChanged = nextAccountId !== currentRealtimeAccountId.value
    currentRealtimeAccountId.value = nextAccountId
    if (accountChanged) {
      statusRequestSequence++
      status.value = null
      loading.value = false
      error.value = ''
    }
    if (!tokenRef.value)
      return

    if (nextAccountId && (accountChanged || (!status.value && !loading.value)))
      void fetchStatus(nextAccountId)

    const client = ensureRealtimeSocket()
    client.auth = {
      token: tokenRef.value,
      accountId: currentRealtimeAccountId.value || 'all',
    }

    if (client.connected) {
      client.emit('subscribe', { accountId: currentRealtimeAccountId.value || 'all' })
      return
    }
    client.connect()
  }

  function disconnectRealtime() {
    clearReconnectDelayTimer()
    dropPendingLogs()
    hasRealtimeConnected = false
    realtimeReconnecting.value = false
    if (!socket)
      return
    socket.off('connect')
    socket.off('ready')
    socket.off('panel:version')
    socket.off('disconnect')
    socket.off('connect_error')
    socket.off('status:update', handleRealtimeStatus)
    socket.off('log:new', handleRealtimeLog)
    socket.off('log:batch', handleRealtimeLogBatch)
    socket.off('logs:snapshot', handleRealtimeLogsSnapshot)
    ;(socket.io as any)?.off?.('reconnect_attempt', handleReconnectAttempt)
    socket.disconnect()
    socket = null
    realtimeConnected.value = false
  }

  async function fetchStatus(accountId: string) {
    if (!accountId)
      return
    const sequence = ++statusRequestSequence
    loading.value = true
    try {
      const { data } = await api.get('/api/status', {
        headers: { 'x-account-id': accountId },
      })
      if (sequence !== statusRequestSequence)
        return
      if (data.ok) {
        status.value = normalizeStatusPayload(data.data)
        error.value = ''
      }
      else {
        error.value = getApiErrorMessage(data, '获取状态失败')
      }
    }
    catch (e: any) {
      if (sequence === statusRequestSequence)
        error.value = getApiErrorMessage(e, '获取状态失败')
    }
    finally {
      if (sequence === statusRequestSequence)
        loading.value = false
    }
  }

  async function fetchLogs(accountId: string, options: any = {}) {
    if (!accountId && options.accountId !== 'all')
      return
    const params: any = { limit: 100, ...options }
    const headers: any = {}
    if (accountId && accountId !== 'all') {
      headers['x-account-id'] = accountId
    }
    else {
      params.accountId = 'all'
    }

    try {
      const { data } = await api.get('/api/logs', { headers, params })
      if (data.ok) {
        // 就地替换而不是换引用：筛选切换时列表不会整段重建。
        const list = Array.isArray(data.data) ? data.data : []
        dropPendingLogs()
        replaceLogs(logs.value, list, LOG_CACHE_LIMIT)
        error.value = ''
      }
    }
    catch (e: any) {
      console.error(e)
    }
  }

  async function fetchDiamond(accountId: string) {
    const id = String(accountId || '').trim()
    if (!id)
      return
    const sequence = ++diamondRequestSequence
    diamondBalance.value = 0

    try {
      const { data } = await api.get('/api/diamond', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (data.ok && sequence === diamondRequestSequence)
        diamondBalance.value = Math.max(0, Number(data.data?.diamond) || 0)
    }
    catch {
      // Supplementary balance data should not disrupt the dashboard.
    }
  }

  async function fetchDailyGifts(accountId: string) {
    if (!accountId)
      return
    const sequence = ++dailyGiftsSequence
    dailyGiftsLoading.value = true
    dailyGiftsError.value = ''
    try {
      const { data } = await api.get('/api/daily-gifts', {
        headers: { 'x-account-id': accountId },
      })
      if (sequence !== dailyGiftsSequence)
        return
      if (data.ok) {
        dailyGifts.value = data.data
      }
      else {
        dailyGiftsError.value = getApiErrorMessage(data, '获取每日奖励失败')
      }
    }
    catch (e) {
      if (sequence === dailyGiftsSequence)
        dailyGiftsError.value = getApiErrorMessage(e, '获取每日奖励失败')
    }
    finally {
      if (sequence === dailyGiftsSequence)
        dailyGiftsLoading.value = false
    }
  }

  function setRealtimeLogsEnabled(enabled: boolean) {
    realtimeLogsEnabled.value = !!enabled
    // 关掉实时日志时把还没刷出去的增量一并丢掉，否则重新打开会突然冒出一批旧日志。
    if (!realtimeLogsEnabled.value)
      dropPendingLogs()
  }

  return {
    status,
    logs,
    dailyGifts,
    dailyGiftsLoading,
    dailyGiftsError,
    diamondBalance,
    loading,
    error,
    realtimeConnected,
    realtimeReconnecting,
    realtimeReconnectCount,
    serverWebBuildId,
    currentAccountConnected,
    realtimeLogsEnabled,
    fetchStatus,
    fetchDiamond,
    fetchLogs,
    fetchDailyGifts,
    setRealtimeLogsEnabled,
    connectRealtime,
    disconnectRealtime,
  }
})
