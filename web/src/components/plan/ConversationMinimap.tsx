import { memo, useMemo, useState, useEffect, useCallback, useRef } from 'react'
import type { OverlayScrollbarsComponentRef } from 'overlayscrollbars-react'
import { useT } from '../../hooks/useT'
import { FEED_REVEAL_EVENT } from './feed-window'
import type { DisplayItem } from './groupMessages.js'

export interface ConversationTurn {
  messageId: string
  userText: string
  assistantText: string
  timestamp: string
  index: number
}

function cleanPreviewText(raw: string, maxLen = 180): string {
  const collapsed = raw
    .replace(/```[\s\S]*?```/g, ' [code] ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (collapsed.length <= maxLen) return collapsed
  return `${collapsed.slice(0, maxLen).trimEnd()}…`
}

export function isConversationUserMessage(message: { role: string; content?: string; messageKind?: string }): boolean {
  if (message.role !== 'user') return false
  if (
    message.messageKind === 'auto-prompt' ||
    message.messageKind === 'workflow-started' ||
    message.messageKind === 'task-completed'
  ) {
    return false
  }
  const trimmed = (message.content ?? '').trim()
  if (!trimmed) return false
  if (trimmed.startsWith('<system-reminder')) return false
  return true
}

export function extractConversationTurns(displayItems: DisplayItem[]): ConversationTurn[] {
  const turns: ConversationTurn[] = []
  let current: ConversationTurn | null = null

  for (const item of displayItems) {
    if (item.type !== 'message') continue
    const msg = item.message
    if (msg.role === 'user') {
      if (!isConversationUserMessage(msg)) continue
      const userText = cleanPreviewText(msg.content || '', 160)
      if (!userText) continue
      current = {
        messageId: msg.id,
        userText,
        assistantText: '',
        timestamp: msg.timestamp,
        index: turns.length + 1,
      }
      turns.push(current)
    } else if (msg.role === 'assistant' && current && !current.assistantText) {
      const reply = cleanPreviewText(msg.content || '', 200)
      if (reply) {
        current.assistantText = reply
      }
    }
  }

  return turns
}

function formatTurnTime(timestamp: string): string {
  if (!timestamp) return ''
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  try {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  } catch {
    return ''
  }
}

interface ConversationMinimapProps {
  displayItems: DisplayItem[]
  scrollContainerRef: React.RefObject<OverlayScrollbarsComponentRef<'div'> | null>
  onBeforeJump?: () => void
}

export const ConversationMinimap = memo(function ConversationMinimap({
  displayItems,
  scrollContainerRef,
  onBeforeJump,
}: ConversationMinimapProps) {
  const t = useT()
  const turns = useMemo(() => extractConversationTurns(displayItems), [displayItems])
  const [activeIndex, setActiveIndex] = useState<number>(Math.max(0, turns.length - 1))
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const [previewTopPct, setPreviewTopPct] = useState<number>(50)
  const railRef = useRef<HTMLDivElement>(null)
  const rafRef = useRef<number | null>(null)
  const jumpRafRef = useRef<number | null>(null)

  const getViewport = useCallback((): HTMLElement | null => {
    const instance = scrollContainerRef.current?.osInstance()
    return (instance?.elements().viewport as HTMLElement | undefined) ?? null
  }, [scrollContainerRef])

  // Keep activeIndex in bounds when turns change
  useEffect(() => {
    setActiveIndex((prev) => {
      if (turns.length === 0) return 0
      if (prev >= turns.length) return turns.length - 1
      return prev
    })
  }, [turns.length])

  // Track which user turn is currently visible in the viewport
  useEffect(() => {
    if (turns.length < 2) return
    const viewport = getViewport()
    if (!viewport) return

    const updateActive = () => {
      rafRef.current = null
      const gapToBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
      if (gapToBottom <= 48) {
        setActiveIndex(turns.length - 1)
        return
      }
      const viewportRect = viewport.getBoundingClientRect()
      const anchorY = viewportRect.top + viewportRect.height * 0.35

      let bestIdx = 0
      let foundInDom = false
      for (let i = 0; i < turns.length; i++) {
        const turn = turns[i]!
        const el = viewport.querySelector(`[data-message-id="${CSS.escape(turn.messageId)}"]`)
        if (!el) continue
        foundInDom = true
        const rect = el.getBoundingClientRect()
        if (rect.top <= anchorY) {
          bestIdx = i
        } else {
          break
        }
      }
      if (foundInDom) {
        setActiveIndex(bestIdx)
      }
    }

    const onScroll = () => {
      if (rafRef.current !== null) return
      rafRef.current = requestAnimationFrame(updateActive)
    }

    updateActive()
    viewport.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      viewport.removeEventListener('scroll', onScroll)
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [turns, getViewport])

  useEffect(() => {
    return () => {
      if (jumpRafRef.current !== null) {
        cancelAnimationFrame(jumpRafRef.current)
        jumpRafRef.current = null
      }
    }
  }, [])

  const scrollToElement = useCallback((viewport: HTMLElement, el: HTMLElement) => {
    const vpRect = viewport.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const targetTop = Math.max(0, viewport.scrollTop + (elRect.top - vpRect.top) - 16)
    if (typeof viewport.scrollTo === 'function') {
      viewport.scrollTo({ top: targetTop, behavior: 'smooth' })
    } else if (typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [])

  const handleSelect = useCallback(
    (index: number) => {
      const turn = turns[index]
      if (!turn) return
      if (jumpRafRef.current !== null) {
        cancelAnimationFrame(jumpRafRef.current)
        jumpRafRef.current = null
      }
      setActiveIndex(index)
      onBeforeJump?.()

      const viewport = getViewport()
      if (!viewport) return

      const selector = `[data-message-id="${CSS.escape(turn.messageId)}"]`
      const immediate = viewport.querySelector(selector) as HTMLElement | null
      if (immediate) {
        scrollToElement(viewport, immediate)
        return
      }

      // Ask ChatFeedItems to reveal virtualized older messages, then wait for mount.
      window.dispatchEvent(new CustomEvent(FEED_REVEAL_EVENT, { detail: { index: 0 } }))
      let attempts = 0
      const maxAttempts = 20
      const tryScroll = () => {
        jumpRafRef.current = null
        const vp = getViewport()
        if (!vp) return
        const el = vp.querySelector(selector) as HTMLElement | null
        if (el) {
          scrollToElement(vp, el)
          return
        }
        attempts++
        if (attempts < maxAttempts) {
          jumpRafRef.current = requestAnimationFrame(tryScroll)
        } else {
          const ratio = turns.length > 1 ? index / (turns.length - 1) : 0
          const targetTop = Math.max(0, ratio * Math.max(0, vp.scrollHeight - vp.clientHeight))
          vp.scrollTo?.({ top: targetTop, behavior: 'smooth' })
        }
      }
      jumpRafRef.current = requestAnimationFrame(tryScroll)
    },
    [turns, getViewport, onBeforeJump, scrollToElement],
  )

  const handleMouseEnter = useCallback((index: number, e: React.MouseEvent<HTMLButtonElement>) => {
    setHoveredIndex(index)
    const rail = railRef.current
    if (!rail) return
    const railRect = rail.getBoundingClientRect()
    const btnRect = e.currentTarget.getBoundingClientRect()
    const center = btnRect.top + btnRect.height / 2 - railRect.top
    const pct = railRect.height > 0 ? (center / railRect.height) * 100 : 50
    setPreviewTopPct(Math.max(10, Math.min(90, pct)))
  }, [])

  if (turns.length < 2) return null

  const hoveredTurn = hoveredIndex !== null ? turns[hoveredIndex] : null
  const total = turns.length
  const useCompactBars = total > 24

  return (
    <nav
      ref={railRef}
      aria-label={t({ en: 'Conversation turns', fr: 'Navigation dans la conversation' })}
      data-testid="conversation-minimap"
      className="hidden sm:flex flex-col items-center justify-center gap-[5px] py-2 px-0.5 absolute right-2.5 top-1/2 -translate-y-1/2 z-20 max-h-[75%] select-none"
      onMouseLeave={() => setHoveredIndex(null)}
    >
      {hoveredTurn && (
        <div
          data-testid="conversation-minimap-preview"
          style={{ top: `${previewTopPct}%` }}
          className="absolute right-full mr-2.5 -translate-y-1/2 w-[280px] rounded-xl bg-bg-secondary/95 backdrop-blur-md border border-border shadow-2xl p-3 pointer-events-none text-left"
        >
          <p className="text-xs font-semibold text-text-primary line-clamp-2 leading-snug break-words">
            {hoveredTurn.userText}
          </p>
          {hoveredTurn.assistantText && (
            <p className="text-[11px] text-text-muted line-clamp-3 leading-snug mt-1.5 break-words">
              {hoveredTurn.assistantText}
            </p>
          )}
          <div className="mt-2 flex items-center justify-between text-[11px] text-text-muted tabular-nums">
            <span>
              {t({ en: '{{index}} of {{total}}', fr: '{{index}} sur {{total}}' }, { index: hoveredTurn.index, total })}
            </span>
            <span>{formatTurnTime(hoveredTurn.timestamp)}</span>
          </div>
        </div>
      )}

      {turns.map((turn, idx) => {
        const isActive = idx === activeIndex
        const isHovered = idx === hoveredIndex
        return (
          <button
            key={turn.messageId}
            type="button"
            data-testid={`conversation-minimap-dot-${idx}`}
            aria-label={t(
              { en: 'Jump to turn {{index}} of {{total}}', fr: 'Aller au tour {{index}} sur {{total}}' },
              { index: turn.index, total },
            )}
            aria-current={isActive ? 'true' : undefined}
            onClick={() => handleSelect(idx)}
            onMouseEnter={(e) => handleMouseEnter(idx, e)}
            onFocus={() => setHoveredIndex(idx)}
            className="flex items-center justify-center w-3.5 h-2.5 shrink-0 cursor-pointer focus:outline-none group/dot"
          >
            <span
              className={`block transition-all duration-150 ${
                isActive
                  ? 'w-[7px] h-[7px] rounded-full bg-text-primary shadow-sm'
                  : isHovered
                    ? 'w-[7px] h-[7px] rounded-full bg-text-primary/85 scale-110'
                    : useCompactBars
                      ? 'w-[3px] h-[8px] rounded-full bg-text-muted/35 group-hover/dot:bg-text-primary/80'
                      : 'w-[5px] h-[5px] rounded-full bg-text-muted/40 group-hover/dot:bg-text-primary/80'
              }`}
            />
          </button>
        )
      })}
    </nav>
  )
})
