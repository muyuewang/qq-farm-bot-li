import { onBeforeUnmount, ref } from 'vue'

/** 复制成功后的对勾反馈在 2.5 秒后自动熄灭；连续复制会重新计时。 */
export const COPY_FEEDBACK_MS = 2500

/**
 * 兜底复制：部分内嵌浏览器 / 非安全上下文里 navigator.clipboard 被拒绝，
 * 这里退回旧的 document.execCommand('copy')（临时 textarea + 选中 + 复制）。
 */
function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined') return false
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.top = '-1000px'
    ta.style.left = '-1000px'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    ta.setSelectionRange(0, ta.value.length)
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

async function writeClipboard(text: string): Promise<void> {
  const nav = typeof navigator === 'undefined' ? undefined : navigator
  if (nav?.clipboard?.writeText) {
    try {
      await nav.clipboard.writeText(text)
      return
    } catch {
      // 落到 execCommand 兜底
    }
  }
  if (!legacyCopy(text)) {
    throw new Error('clipboard unavailable')
  }
}

export function useCopyFeedback(duration = COPY_FEEDBACK_MS) {
  const copied = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  function reset() {
    clearTimeout(timer)
    timer = undefined
    copied.value = false
  }

  async function copy(text: string) {
    await writeClipboard(text)
    clearTimeout(timer)
    copied.value = true
    timer = setTimeout(() => {
      copied.value = false
      timer = undefined
    }, duration)
  }

  onBeforeUnmount(() => clearTimeout(timer))
  return { copied, copy, reset }
}
