<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import { useToastStore } from '@/stores/toast'

interface DetectedSource {
  id: 'qq' | 'wx'
  platform: 'qq' | 'wx'
  label: string
  clientVersion: string
  packageVersion?: string
  settingsFile: string
  detectedAtMs: number
  cdnServer: string
  bundleVers: Record<string, string>
}

interface SyncSummary {
  configsUpdated: number
  updatedConfigFiles: string[]
  addedItems: number
  addedPlants: number
  addedIllustrated: number
  addedMutants: number
  addedItemNames: string[]
  imagesChecked: number
  imagesAdded: number
  imagesUpdated: number
  imagesSkipped: number
  imagesFailed: number
  mutantImagesAdded: number
  mutantImagesUpdated: number
  mutantImagesSkipped: number
  unmappedCount: number
  reloadedWorkers: number
  totalWorkers: number
}

interface GameResourceSyncStatus {
  activeCounts: {
    plants: number
    items: number
    seeds: number
    fruits: number
    illustrated: number
    mutants: number
    buffs: number
    goods: number
    images: number
    mutantImages: number
  }
  hasOverlay: boolean
  overlayFiles: {
    configs: number
    images: number
    mutantImages: number
  }
  lastSync: {
    syncedAt: number
    sourceId: string
    sourceLabel: string
    clientVersion: string
    cdnServer: string
    bundleVers: Record<string, string>
    summary: SyncSummary
  } | null
  localScanSupported: boolean
  detectedSources: DetectedSource[]
  job: {
    id: string
    status: 'running' | 'succeeded' | 'failed'
    phase: string
    progress: { current: number, total: number }
    startedAt: number
    finishedAt: number | null
    error: string
    summary: SyncSummary | null
    recentLogs: string[]
  } | null
}

const toast = useToastStore()
const loading = ref(false)
const scanning = ref(false)
const submitting = ref(false)
const resetting = ref(false)
const confirmResetOpen = ref(false)
const actionError = ref('')
const status = ref<GameResourceSyncStatus | null>(null)
const selectedSource = ref<'qq' | 'wx' | 'settings'>('settings')
const sourceTouched = ref(false)
const settingsText = ref('')
const loadedFileName = ref('')
const forceAllImages = ref(false)
const fileInputRef = ref<HTMLInputElement | null>(null)
const dragOver = ref(false)
const pasteOpen = ref(false)

/** QQ Windows 客户端缓存小游戏包的目录；资源管理器地址栏可直接打开含 %APPDATA% 的路径。 */
const QQ_SETTINGS_DIR = '%APPDATA%\\QQEX\\miniapp\\temps\\miniapp_src'
const QQ_SETTINGS_HINT = `${QQ_SETTINGS_DIR}\\1112386029_…\\src\\settings.*.json`

let active = true
let pollTimer: ReturnType<typeof setTimeout> | null = null
const numFormatter = new Intl.NumberFormat('zh-CN')

function clearPollTimer() {
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

function schedulePollIfRunning() {
  clearPollTimer()
  if (!active || status.value?.job?.status !== 'running')
    return
  pollTimer = setTimeout(async () => {
    pollTimer = null
    if (!active)
      return
    const prevId = status.value?.job?.id
    await loadStatus({ silent: true })
    const job = status.value?.job
    if (job && job.id === prevId && job.status === 'succeeded')
      toast.success('官方配置与图标同步完成并已热重载')
    else if (job && job.id === prevId && job.status === 'failed')
      toast.error(job.error || '官方资源同步失败')
  }, 1000)
}

function syncDefaultSourceSelection(next: GameResourceSyncStatus) {
  if (!sourceTouched.value) {
    selectedSource.value = next.detectedSources[0]?.id || 'settings'
    return
  }
  if (selectedSource.value !== 'settings' && !next.detectedSources.some(s => s.id === selectedSource.value)) {
    selectedSource.value = next.detectedSources[0]?.id || 'settings'
  }
}

async function loadStatus(options: { silent?: boolean } = {}) {
  if (!options.silent) {
    loading.value = true
    actionError.value = ''
  }
  try {
    const { data } = await api.get('/api/system/game-resources/status', { skipErrorToast: true, timeout: 15_000 } as any)
    if (data?.ok && data.data) {
      status.value = data.data
      syncDefaultSourceSelection(data.data)
      schedulePollIfRunning()
    }
  }
  catch (e: any) {
    if (!options.silent)
      actionError.value = getApiErrorMessage(e, '获取资源同步状态失败')
  }
  finally {
    if (!options.silent)
      loading.value = false
  }
}

const isBusy = computed(() => status.value?.job?.status === 'running' || submitting.value || resetting.value)

async function handleScanLocalSources() {
  if (scanning.value || isBusy.value)
    return
  scanning.value = true
  actionError.value = ''
  try {
    const { data } = await api.post('/api/system/game-resources/scan', {}, { skipErrorToast: true, timeout: 20_000 } as any)
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '扫描本机缓存失败'))
    status.value = data.data
    sourceTouched.value = false
    syncDefaultSourceSelection(data.data)
    const count = data.data.detectedSources?.length || 0
    if (count > 0)
      toast.success(`已检测到 ${count} 个官方客户端缓存`)
    else
      toast.info('未检测到本机 QQ/微信官方缓存，可导入 settings.json')
  }
  catch (e: any) {
    actionError.value = getApiErrorMessage(e, '扫描本机缓存失败')
  }
  finally {
    scanning.value = false
  }
}

function selectSourceMode(mode: 'qq' | 'wx' | 'settings') {
  sourceTouched.value = true
  selectedSource.value = mode
  actionError.value = ''
}

function triggerFilePick() {
  fileInputRef.value?.click()
}

async function loadSettingsFile(file: File) {
  try {
    if (file.size > 128 * 1024)
      throw new Error('所选文件超过 128KB，请确认是否为官方 settings.*.json')
    settingsText.value = await file.text()
    loadedFileName.value = file.name
    sourceTouched.value = true
    selectedSource.value = 'settings'
    actionError.value = ''
  }
  catch (e: any) {
    actionError.value = getApiErrorMessage(e, '读取文件失败')
  }
}

async function handleFileSelected(event: Event) {
  const input = event.target as HTMLInputElement | null
  const file = input?.files?.[0]
  if (input)
    input.value = ''
  if (file)
    await loadSettingsFile(file)
}

async function handleDrop(event: DragEvent) {
  dragOver.value = false
  if (isBusy.value)
    return
  const file = event.dataTransfer?.files?.[0]
  if (file)
    await loadSettingsFile(file)
}

function clearLoadedSettings() {
  settingsText.value = ''
  loadedFileName.value = ''
}

async function copyQqSettingsDir() {
  const text = QQ_SETTINGS_DIR
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    }
    else {
      const area = document.createElement('textarea')
      area.value = text
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      const copied = document.execCommand('copy')
      document.body.removeChild(area)
      if (!copied)
        throw new Error('copy failed')
    }
    toast.success('已复制目录，可粘贴到资源管理器地址栏打开')
  }
  catch {
    toast.warning(`复制失败，请手动复制：${text}`)
  }
}

const parsedPreview = computed(() => {
  const raw = settingsText.value.trim()
  if (!raw)
    return { valid: false, message: '', mainscene: '', bundleCount: 0 }
  try {
    const obj = JSON.parse(raw)
    const assets = obj?.assets && typeof obj.assets === 'object' ? obj.assets : obj
    const bundleVers = assets?.bundleVers
    if (!bundleVers || typeof bundleVers !== 'object' || !bundleVers.mainscene)
      return { valid: false, message: '缺少 assets.bundleVers.mainscene 字段', mainscene: '', bundleCount: 0 }
    return {
      valid: true,
      message: '',
      mainscene: String(bundleVers.mainscene),
      bundleCount: Object.keys(bundleVers).length,
    }
  }
  catch {
    return { valid: false, message: 'JSON 格式无效，请粘贴完整 settings.*.json 内容', mainscene: '', bundleCount: 0 }
  }
})

const canStartSync = computed(() => {
  if (isBusy.value || scanning.value)
    return false
  if (selectedSource.value === 'settings')
    return parsedPreview.value.valid
  return Boolean(status.value?.detectedSources.some(s => s.id === selectedSource.value))
})

async function handleStartSync() {
  if (!canStartSync.value)
    return
  submitting.value = true
  actionError.value = ''
  try {
    const payload = {
      sourceMode: selectedSource.value,
      ...(selectedSource.value === 'settings' ? { settingsJson: settingsText.value.trim() } : {}),
      forceAllImages: forceAllImages.value,
    }
    const { data } = await api.post('/api/system/game-resources/sync', payload, { skipErrorToast: true, timeout: 30_000 } as any)
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '启动官方资源同步失败'))
    status.value = data.data
    schedulePollIfRunning()
    toast.info('已启动官方资源同步任务')
  }
  catch (e: any) {
    actionError.value = getApiErrorMessage(e, '启动官方资源同步失败')
  }
  finally {
    submitting.value = false
  }
}

async function handleConfirmReset() {
  if (resetting.value || status.value?.job?.status === 'running')
    return
  resetting.value = true
  actionError.value = ''
  try {
    const { data } = await api.post('/api/system/game-resources/reset', {}, { skipErrorToast: true, timeout: 30_000 } as any)
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '恢复内置资源失败'))
    status.value = data.data.status
    confirmResetOpen.value = false
    const reloaded = Number(data.data?.reload?.reloadedWorkers) || 0
    toast.success(`已清理运行覆盖层并恢复内置资源（已重载 ${reloaded} 个账号）`)
  }
  catch (e: any) {
    actionError.value = getApiErrorMessage(e, '恢复内置资源失败')
  }
  finally {
    resetting.value = false
  }
}

const syncHeadline = computed<{ label: string, tone: 'busy' | 'ok' | 'warn' | 'muted' }>(() => {
  const s = status.value
  if (!s)
    return { label: '', tone: 'muted' }
  if (s.job?.status === 'running')
    return { label: '同步中', tone: 'busy' }
  if (s.job?.status === 'failed')
    return { label: '同步失败', tone: 'warn' }
  if (s.hasOverlay)
    return { label: '已同步', tone: 'ok' }
  return { label: '内置资源', tone: 'muted' }
})

const currentSourceLabel = computed(() => {
  const s = status.value
  if (!s)
    return ''
  if (s.hasOverlay && s.lastSync)
    return s.lastSync.sourceLabel
  return s.detectedSources.length
    ? `检测到 ${s.detectedSources.length} 个本机缓存，可直接同步`
    : '尚未同步官方资源'
})

const progressPercent = computed(() => {
  const prog = status.value?.job?.progress
  if (!prog || prog.total <= 0)
    return 0
  return Math.min(100, Math.round((prog.current / prog.total) * 100))
})

function formatSyncTime(ms: number | null | undefined): string {
  if (!ms)
    return '未同步'
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function formatSummaryLine(summary: SyncSummary): string {
  const parts = [
    `配置更新 ${summary.configsUpdated} 份`,
    `新增作物 ${summary.addedPlants} / 物品 ${summary.addedItems} / 图鉴 ${summary.addedIllustrated}`,
    `图标 +${summary.imagesAdded} / 更新 ${summary.imagesUpdated} / 跳过 ${summary.imagesSkipped}`,
    `变异贴图 +${summary.mutantImagesAdded} / 更新 ${summary.mutantImagesUpdated}`,
  ]
  if (summary.imagesFailed > 0)
    parts.push(`失败 ${summary.imagesFailed}`)
  parts.push(`已热重载 ${summary.reloadedWorkers} 个账号`)
  return parts.join(' · ')
}

onMounted(() => {
  void loadStatus()
})

onBeforeUnmount(() => {
  active = false
  clearPollTimer()
})
</script>

<template>
  <div v-if="loading && !status" class="py-6 text-center text-gray-500">
    <span class="i-svg-spinners-90-ring-with-bg inline-block text-2xl" />
  </div>
  <div v-else-if="status" class="sync-workspace">
    <!-- 当前生效的资源：首行是状态与来源，次行是数量与同步时间。 -->
    <div class="sync-current">
      <div class="sync-current__main">
        <div class="sync-current__title">
          <span class="sync-badge" :class="`sync-badge--${syncHeadline.tone}`">
            <span v-if="syncHeadline.tone === 'busy'" class="i-svg-spinners-90-ring-with-bg" aria-hidden="true" />
            {{ syncHeadline.label }}
          </span>
          <span class="sync-current__source" :title="currentSourceLabel">{{ currentSourceLabel }}</span>
        </div>
        <p class="sync-current__meta">
          <span>
            植物 {{ numFormatter.format(status.activeCounts.plants) }}
            · 物品 {{ numFormatter.format(status.activeCounts.items) }}
            · 图鉴 {{ numFormatter.format(status.activeCounts.illustrated) }}
            · 图标 {{ numFormatter.format(status.activeCounts.images) }}
          </span>
          <span v-if="status.lastSync">{{ formatSyncTime(status.lastSync.syncedAt) }} 同步</span>
        </p>
      </div>
      <div class="sync-actions">
        <BaseButton
          v-if="status.localScanSupported"
          variant="secondary"
          size="sm"
          :loading="scanning"
          :disabled="isBusy"
          @click="handleScanLocalSources"
        >
          <template #icon>
            <span class="i-carbon-search" aria-hidden="true" />
          </template>
          扫描本机缓存
        </BaseButton>
        <BaseButton
          v-if="status.hasOverlay"
          variant="secondary"
          size="sm"
          :disabled="isBusy || scanning"
          @click="confirmResetOpen = true"
        >
          恢复内置
        </BaseButton>
      </div>
    </div>

    <!-- 同步来源：只有检测到本机缓存时才需要选择。 -->
    <div v-if="status.detectedSources.length" class="sync-segment" role="radiogroup" aria-label="同步来源">
      <button
        v-for="src in status.detectedSources"
        :key="src.id"
        type="button"
        role="radio"
        class="sync-segment__btn"
        :class="{ 'is-active': selectedSource === src.id }"
        :aria-checked="selectedSource === src.id"
        :disabled="isBusy"
        :title="`mainscene@${src.bundleVers.mainscene}`"
        @click="selectSourceMode(src.id)"
      >
        {{ src.label }}
      </button>
      <button
        type="button"
        role="radio"
        class="sync-segment__btn"
        :class="{ 'is-active': selectedSource === 'settings' }"
        :aria-checked="selectedSource === 'settings'"
        :disabled="isBusy"
        @click="selectSourceMode('settings')"
      >
        手动导入
      </button>
    </div>

    <div v-if="selectedSource === 'settings'" class="sync-import">
      <input
        ref="fileInputRef"
        type="file"
        accept=".json,application/json"
        class="hidden"
        @change="handleFileSelected"
      >
      <!-- 选择或拖入官方 settings.*.json；载入后显示解析结果。 -->
      <div
        class="sync-drop"
        :class="{ 'is-over': dragOver, 'is-loaded': parsedPreview.valid, 'is-invalid': !parsedPreview.valid && !!parsedPreview.message }"
        @dragenter.prevent="dragOver = true"
        @dragover.prevent="dragOver = true"
        @dragleave.prevent="dragOver = false"
        @drop.prevent="handleDrop"
      >
        <span class="sync-drop__icon" :class="parsedPreview.valid ? 'i-carbon-document-tasks' : 'i-carbon-document-import'" aria-hidden="true" />
        <div class="sync-drop__text">
          <template v-if="parsedPreview.valid">
            <strong>{{ loadedFileName || '已粘贴的内容' }}</strong>
            <small>mainscene@{{ parsedPreview.mainscene }} · {{ parsedPreview.bundleCount }} 个资源包</small>
          </template>
          <template v-else-if="parsedPreview.message">
            <strong>{{ loadedFileName || '粘贴的内容' }}无法识别</strong>
            <small class="is-warn">{{ parsedPreview.message }}</small>
          </template>
          <template v-else>
            <strong>选择或拖入 settings.*.json</strong>
            <small>官方小游戏包里的资源清单，不超过 128KB</small>
          </template>
        </div>
        <BaseButton size="sm" variant="secondary" :disabled="isBusy" @click="triggerFilePick">
          {{ settingsText.trim() ? '重新选择' : '选择文件' }}
        </BaseButton>
        <BaseButton v-if="settingsText.trim()" size="sm" variant="text" :disabled="isBusy" @click="clearLoadedSettings">
          清除
        </BaseButton>
      </div>

      <div class="sync-locate">
        <span>在装有 QQ 的 Windows 电脑上，文件位于</span>
        <code>{{ QQ_SETTINGS_HINT }}</code>
        <button type="button" class="sync-link" @click="copyQqSettingsDir">
          复制目录
        </button>
      </div>

      <button type="button" class="sync-link sync-paste-toggle" :aria-expanded="pasteOpen" @click="pasteOpen = !pasteOpen">
        <span class="sync-paste-toggle__chevron i-carbon-chevron-right" :class="{ 'is-open': pasteOpen }" aria-hidden="true" />
        粘贴文件内容
      </button>
      <BaseTextarea
        v-if="pasteOpen"
        v-model="settingsText"
        :rows="4"
        :disabled="isBusy"
        placeholder="把 settings.*.json 的完整内容粘贴到这里"
        class="text-xs font-mono"
        @update:model-value="loadedFileName = ''"
      />
    </div>

    <div class="sync-foot">
      <label class="sync-force-toggle" title="默认只拉取新增或变更的图标与变异贴图">
        <input v-model="forceAllImages" type="checkbox" :disabled="isBusy">
        <span>重新校验全部图标</span>
      </label>
      <BaseButton
        variant="primary"
        size="sm"
        :loading="submitting || status.job?.status === 'running'"
        :disabled="!canStartSync"
        @click="handleStartSync"
      >
        <template #icon>
          <span class="i-carbon-cloud-download" aria-hidden="true" />
        </template>
        同步官方资源
      </BaseButton>
    </div>

    <div
      v-if="status.job"
      class="sync-job"
      :class="`sync-job--${status.job.status}`"
      role="status"
    >
      <div class="sync-job__head">
        <span
          v-if="status.job.status === 'running'"
          class="sync-job__icon i-svg-spinners-90-ring-with-bg"
          aria-hidden="true"
        />
        <span
          v-else-if="status.job.status === 'succeeded'"
          class="sync-job__icon i-carbon-checkmark-filled"
          aria-hidden="true"
        />
        <span v-else class="sync-job__icon i-carbon-warning-filled" aria-hidden="true" />
        <span class="min-w-0 flex-1 truncate font-semibold">
          {{ status.job.phase }}
        </span>
        <span v-if="status.job.progress.total > 0" class="sync-job__progress-text">
          {{ status.job.progress.current }} / {{ status.job.progress.total }}
        </span>
      </div>
      <div v-if="status.job.status === 'running' && status.job.progress.total > 0" class="sync-progress">
        <div class="sync-progress__bar" :style="{ width: `${progressPercent}%` }" />
      </div>
      <div v-if="status.job.summary" class="sync-job__summary">
        {{ formatSummaryLine(status.job.summary) }}
        <template v-if="status.job.summary.addedItemNames.length">
          · 新增条目：{{ status.job.summary.addedItemNames.join('、') }}
        </template>
      </div>
      <div v-if="status.job.error" class="sync-job__error">
        {{ status.job.error }}
      </div>
      <pre v-if="status.job.recentLogs.length" class="sync-job__log">{{ status.job.recentLogs.slice(-6).join('\n') }}</pre>
    </div>

    <div v-if="actionError" role="alert" class="text-xs text-red-600 dark:text-red-400">
      {{ actionError }}
    </div>

    <ConfirmModal
      :show="confirmResetOpen"
      :loading="resetting"
      title="恢复为内置资源？"
      type="danger"
      confirm-text="恢复内置"
      message="将删除运行目录中同步的官方配置与图标覆盖层，并立即热重载恢复为版本内置资源，不影响 Git 仓库与账号数据。"
      @confirm="handleConfirmReset"
      @cancel="confirmResetOpen = false"
    />
  </div>
</template>

<style scoped>
.sync-workspace {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 与“版本更新”的当前版本卡同一结构：首行状态与来源，次行数量与时间。 */
.sync-current {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
}

.sync-current__main {
  display: flex;
  min-width: 0;
  flex: 1 1 320px;
  flex-direction: column;
  gap: 6px;
}

.sync-current__title {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.sync-current__source {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-600);
  line-height: 22px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sync-current__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin: 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 20px;
  font-variant-numeric: tabular-nums;
}

.sync-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.sync-badge {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: var(--fw-600);
  line-height: 18px;
  white-space: nowrap;
}

.sync-badge--ok {
  background: var(--ui-primary-soft);

  background: color-mix(in srgb, var(--ui-primary) 13%, transparent);
  color: var(--ui-primary);
}

.sync-badge--busy {
  background: var(--ui-blue-soft);
  color: var(--ui-blue);
}

.sync-badge--warn {
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
}

.sync-badge--muted {
  border: 1px solid var(--ui-border);
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
}

/* 来源切换：检测到本机缓存时才出现。 */
.sync-segment {
  display: inline-flex;
  max-width: 100%;
  align-self: flex-start;
  gap: 2px;
  padding: 3px;
  overflow-x: auto;
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.sync-segment__btn {
  flex: none;
  padding: 5px 12px;
  border: 0;
  border-radius: 7px;
  color: var(--ui-muted);
  background: transparent;
  font: inherit;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
}

.sync-segment__btn.is-active {
  color: var(--ui-ink);
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-sm);
  font-weight: var(--fw-600);
}

.sync-segment__btn:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.sync-segment__btn:focus-visible,
.sync-link:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.sync-import {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 文件框：点选或拖入，载入后显示文件名与解析结果。 */
.sync-drop {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 12px;
  padding: 12px 14px;
  border: 1px dashed var(--ui-border-strong);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);

  background: color-mix(in srgb, var(--ui-surface-soft) 60%, transparent);
  transition:
    border-color 0.15s ease,
    background 0.15s ease;
}

.sync-drop.is-over {
  border-color: var(--ui-primary);
  background: var(--ui-primary-soft);

  background: color-mix(in srgb, var(--ui-primary-soft) 55%, transparent);
}

.sync-drop.is-loaded {
  border-style: solid;
  border-color: var(--ui-border);

  border-color: color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
  background: var(--ui-surface-soft);

  background: color-mix(in srgb, var(--ui-primary-soft) 40%, transparent);
}

.sync-drop.is-invalid {
  border-style: solid;
  border-color: var(--ui-border);

  border-color: color-mix(in srgb, var(--ui-warning) 40%, var(--ui-border));
}

.sync-drop__icon {
  flex-shrink: 0;
  color: var(--ui-muted);
  font-size: 22px;
}

.sync-drop.is-loaded .sync-drop__icon {
  color: var(--ui-primary);
}

.sync-drop__text {
  display: flex;
  min-width: 0;
  flex: 1 1 200px;
  flex-direction: column;
  gap: 2px;
}

.sync-drop__text strong {
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-600);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sync-drop__text small {
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.sync-drop__text small.is-warn {
  color: var(--ui-warning);
}

.sync-locate {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 20px;
}

.sync-locate code {
  min-width: 0;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--ui-surface-soft);
  color: var(--ui-ink);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  word-break: break-all;
}

.sync-link {
  padding: 0;
  border: 0;
  color: var(--ui-primary);
  background: transparent;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.sync-link:hover {
  text-decoration: underline;
}

.sync-paste-toggle {
  display: inline-flex;
  align-self: flex-start;
  align-items: center;
  gap: 2px;
  color: var(--ui-muted);
}

.sync-paste-toggle:hover {
  color: var(--ui-ink);
  text-decoration: none;
}

.sync-paste-toggle__chevron {
  font-size: 14px;
  transition: transform 0.15s ease;
}

.sync-paste-toggle__chevron.is-open {
  transform: rotate(90deg);
}

/* 操作行：校验选项在左，主操作在右，紧跟来源与导入区。 */
.sync-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding-top: 12px;
  border-top: 1px solid var(--ui-border);
}

.sync-force-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ui-muted);
  font-size: 12px;
  cursor: pointer;
  user-select: none;
}

.sync-job {
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
}

.sync-job--running {
  border-color: var(--ui-border);

  border-color: color-mix(in srgb, var(--ui-blue) 35%, var(--ui-border));
}

.sync-job--succeeded {
  border-color: var(--ui-border);

  border-color: color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
}

.sync-job--failed {
  border-color: var(--ui-border);

  border-color: color-mix(in srgb, var(--ui-danger) 40%, var(--ui-border));
}

.sync-job__head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  color: var(--ui-ink);
  font-size: 13px;
}

.sync-job__progress-text {
  flex-shrink: 0;
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.sync-job__icon {
  flex-shrink: 0;
  font-size: 16px;
}

.sync-job--running .sync-job__icon {
  color: var(--ui-blue);
}

.sync-job--succeeded .sync-job__icon {
  color: var(--ui-primary);
}

.sync-job--failed .sync-job__icon {
  color: var(--ui-danger);
}

.sync-progress {
  height: 4px;
  margin: 0 12px 8px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--ui-border);
}

.sync-progress__bar {
  height: 100%;
  background: var(--ui-blue);
  transition: width 0.25s ease;
}

.sync-job__summary {
  padding: 0 12px 9px;
  color: var(--ui-ink);
  font-size: 12px;
  line-height: 1.5;
}

.sync-job__error {
  padding: 0 12px 9px;
  color: var(--ui-danger);
  font-size: 12px;
  line-height: 1.5;
}

.sync-job__log {
  margin: 0;
  padding: 9px 12px;
  border-top: 1px solid var(--ui-border);
  background: var(--ui-surface-soft);

  background: color-mix(in srgb, var(--ui-ink) 4%, transparent);
  color: var(--ui-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
