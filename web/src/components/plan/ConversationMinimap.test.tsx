// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import { createRef } from 'react'
import type { OverlayScrollbarsComponentRef } from 'overlayscrollbars-react'
import { ConversationMinimap, extractConversationTurns } from './ConversationMinimap'
import type { DisplayItem } from './groupMessages.js'

function makeMsg(
  id: string,
  role: 'user' | 'assistant',
  content: string,
  timestamp = '2027-01-02T12:47:00.000Z',
): DisplayItem {
  return {
    type: 'message',
    message: { id, role, content, timestamp },
  }
}

describe('extractConversationTurns', () => {
  it('pairs each non-empty user message with the first following assistant reply', () => {
    const items: DisplayItem[] = [
      makeMsg('u1', 'user', 'First prompt'),
      makeMsg('a1', 'assistant', 'First reply with **markdown**'),
      makeMsg('a1b', 'assistant', 'Second chunk ignored'),
      makeMsg('u2', 'user', '   '),
      {
        type: 'message',
        message: {
          id: 'sys-1',
          role: 'user',
          content: '<system-reminder>Plan Mode CRITICAL</system-reminder>',
          timestamp: '2027-01-02T12:47:00.000Z',
          messageKind: 'auto-prompt',
        },
      },
      {
        type: 'message',
        message: {
          id: 'sys-2',
          role: 'user',
          content: '<system-reminder>Legacy reminder</system-reminder>',
          timestamp: '2027-01-02T12:47:00.000Z',
        },
      },
      makeMsg('u3', 'user', 'Second prompt'),
      makeMsg('a3', 'assistant', 'Second reply'),
    ]

    const turns = extractConversationTurns(items)
    expect(turns).toHaveLength(2)
    expect(turns[0]).toMatchObject({
      messageId: 'u1',
      userText: 'First prompt',
      assistantText: 'First reply with markdown',
      index: 1,
    })
    expect(turns[1]).toMatchObject({
      messageId: 'u3',
      userText: 'Second prompt',
      assistantText: 'Second reply',
      index: 2,
    })
  })
})

describe('ConversationMinimap', () => {
  it('renders nothing when there are fewer than 2 turns', () => {
    const ref = createRef<OverlayScrollbarsComponentRef<'div'>>()
    const { queryByTestId } = render(
      <ConversationMinimap displayItems={[makeMsg('u1', 'user', 'Only one')]} scrollContainerRef={ref} />,
    )
    expect(queryByTestId('conversation-minimap')).toBeNull()
  })

  it('shows preview card on hover and scrolls to the clicked turn', () => {
    const scrollTo = vi.fn()
    const targetEl = document.createElement('div')
    targetEl.setAttribute('data-message-id', 'u1')
    targetEl.getBoundingClientRect = () => ({
      top: 120,
      bottom: 160,
      left: 0,
      right: 100,
      width: 100,
      height: 40,
      x: 0,
      y: 120,
      toJSON: () => ({}),
    })

    const viewport = document.createElement('div')
    viewport.scrollTo = scrollTo
    viewport.getBoundingClientRect = () => ({
      top: 20,
      bottom: 520,
      left: 0,
      right: 400,
      width: 400,
      height: 500,
      x: 0,
      y: 20,
      toJSON: () => ({}),
    })
    Object.defineProperty(viewport, 'scrollTop', { value: 300, writable: true })
    viewport.appendChild(targetEl)

    const onBeforeJump = vi.fn()
    const ref = {
      current: {
        osInstance: () => ({
          elements: () => ({ viewport }),
        }),
      },
    } as unknown as React.RefObject<OverlayScrollbarsComponentRef<'div'> | null>

    const items: DisplayItem[] = [
      makeMsg('u1', 'user', 'Fix the pipeline bug'),
      makeMsg('a1', 'assistant', 'Both issues are fixed and released.'),
      makeMsg('u2', 'user', 'Add minimap'),
      makeMsg('a2', 'assistant', 'Done!'),
    ]

    const { getByTestId, queryByTestId } = render(
      <ConversationMinimap displayItems={items} scrollContainerRef={ref} onBeforeJump={onBeforeJump} />,
    )

    expect(queryByTestId('conversation-minimap-preview')).toBeNull()

    const firstDot = getByTestId('conversation-minimap-dot-0')
    fireEvent.mouseEnter(firstDot)

    const preview = getByTestId('conversation-minimap-preview')
    expect(preview.textContent).toContain('Fix the pipeline bug')
    expect(preview.textContent).toContain('Both issues are fixed and released.')
    expect(preview.textContent).toContain('1 of 2')

    fireEvent.click(firstDot)
    expect(onBeforeJump).toHaveBeenCalledTimes(1)
    expect(scrollTo).toHaveBeenCalledWith({ top: 384, behavior: 'smooth' })
  })

  it('dispatches FEED_REVEAL_EVENT when clicked turn is not mounted yet', () => {
    const viewport = document.createElement('div')
    const onReveal = vi.fn()
    window.addEventListener('openfox:feed-reveal', onReveal)

    const ref = {
      current: {
        osInstance: () => ({
          elements: () => ({ viewport }),
        }),
      },
    } as unknown as React.RefObject<OverlayScrollbarsComponentRef<'div'> | null>

    const items: DisplayItem[] = [makeMsg('u1', 'user', 'Old prompt'), makeMsg('u2', 'user', 'Recent prompt')]

    const { getByTestId } = render(<ConversationMinimap displayItems={items} scrollContainerRef={ref} />)
    fireEvent.click(getByTestId('conversation-minimap-dot-0'))

    window.removeEventListener('openfox:feed-reveal', onReveal)
    expect(onReveal).toHaveBeenCalledTimes(1)
  })
})
