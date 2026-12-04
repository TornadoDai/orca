// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PANEL_WATCHDOG_PONG_TIMEOUT_MS } from '../../../../../shared/plugins/frames/plugin-frame-bridge'
import type { PluginHostListEntry } from '../../../../../shared/plugins/plugin-list-entry'
import { usePluginPanelsStore } from '@/store/plugins/catalog/plugin-contribution-catalog'
import { acquireWebviewsDragPassthrough } from '../../browser-pane/host-guest/drag/webview-drag-passthrough'
import { RetainedPluginPanels } from './RetainedPluginPanels'

const KEPT = 'plugin:samples.kept/panel'
const KEPT_TOO = 'plugin:samples.also/panel'
const PLAIN = 'plugin:samples.plain/panel'

function plugin(name: string, retainWhenHidden: boolean): PluginHostListEntry {
  const pluginKey = `samples.${name}`
  return {
    pluginKey,
    consentFingerprint: 'test',
    name,
    version: '1.0.0',
    publisher: 'samples',
    status: 'idle',
    needsReconsent: false,
    isDev: false,
    official: false,
    bundled: false,
    capabilities: [],
    panels: [
      {
        id: 'panel',
        title: name,
        tabKey: `plugin:${pluginKey}/panel`,
        ...(retainWhenHidden ? { retainWhenHidden: true as const } : {})
      }
    ],
    commands: [],
    hasWorker: false,
    restarts: 0
  }
}

let readPanelEntry: ReturnType<typeof vi.fn>
let entryFails: Set<string>

beforeAll(async () => {
  // happy-dom's `<webview>` has no IPC; a no-op send makes it a guest element to the host.
  Object.defineProperty(HTMLElement.prototype, 'send', { value: () => {}, configurable: true })
  // Load the lazy panel module once, so each test's settle only waits on React, not the import.
  await import('./PluginPanel')
}, 60_000)

afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'send')
})

beforeEach(() => {
  entryFails = new Set()
  readPanelEntry = vi.fn(async ({ pluginKey }: { pluginKey: string }) =>
    entryFails.has(pluginKey)
      ? null
      : {
          html: '<p>panel</p>',
          sessionToken: `session:${pluginKey}`,
          guest: { partition: `persist:plugin-${pluginKey}`, url: `orca-plugin://${pluginKey}/` }
        }
  )
  vi.stubGlobal('api', { plugins: { readPanelEntry } })
  usePluginPanelsStore
    .getState()
    .setPlugins([plugin('kept', true), plugin('also', true), plugin('plain', false)])
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Lets the lazy panel module and the entry read settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

function mount(shown: string | null): {
  container: HTMLElement
  show: (tabKey: string | null) => Promise<void>
} {
  const view = render(
    <div>
      <RetainedPluginPanels shownTabKey={shown} />
    </div>
  )
  return {
    container: view.container,
    show: async (tabKey) => {
      view.rerender(
        <div>
          <RetainedPluginPanels shownTabKey={tabKey} />
        </div>
      )
      await settle()
    }
  }
}

const webviewOf = (container: HTMLElement, tabKey: string): Element | null =>
  container.querySelector(
    `webview[src="orca-plugin://${tabKey.slice('plugin:'.length, -'/panel'.length)}/"]`
  )

function frameOf(container: HTMLElement, tabKey: string): HTMLElement {
  const frame = webviewOf(container, tabKey)
  if (!(frame instanceof HTMLElement)) {
    throw new Error(`no frame for ${tabKey}`)
  }
  return frame
}

/** The slot wrapping a panel's frame. */
const slotOf = (container: HTMLElement, tabKey: string): HTMLElement | null =>
  webviewOf(container, tabKey)?.parentElement ?? null

describe('RetainedPluginPanels', () => {
  it('renders nothing while no plugin panel is shown or kept', () => {
    const { container } = mount(null)
    expect(container.firstElementChild?.childElementCount).toBe(0)
  })

  it('keeps an opted-in panel frame across a tab switch and a sidebar close', async () => {
    const { container, show } = mount(KEPT)
    await settle()
    const frame = webviewOf(container, KEPT)
    expect(frame).not.toBeNull()

    await show(PLAIN)
    await show(null)
    await show(KEPT)

    expect(webviewOf(container, KEPT)).toBe(frame)
    expect(readPanelEntry).toHaveBeenCalledTimes(2)
  })

  it('gives a panel that did not opt in a new frame each time it is shown', async () => {
    const { container, show } = mount(PLAIN)
    await settle()
    const frame = webviewOf(container, PLAIN)
    expect(frame).not.toBeNull()

    await show(null)
    expect(webviewOf(container, PLAIN)).toBeNull()
    await show(PLAIN)

    expect(webviewOf(container, PLAIN)).not.toBeNull()
    expect(webviewOf(container, PLAIN)).not.toBe(frame)
  })

  it('hides a kept panel in place: inert, aria-hidden, display none, not a capture surface', async () => {
    const { container, show } = mount(KEPT)
    await settle()
    const slot = slotOf(container, KEPT)
    expect(slot?.getAttribute('data-plugin-panel-surface')).toBe(KEPT)
    expect(slot?.hasAttribute('data-right-sidebar-panel')).toBe(true)

    await show(KEPT_TOO)
    expect(slotOf(container, KEPT)).toBe(slot)
    expect(slot?.style.display).toBe('none')
    expect(slot?.inert).toBe(true)
    expect(slot?.getAttribute('aria-hidden')).toBe('true')
    expect(slot?.hasAttribute('data-plugin-panel-surface')).toBe(false)
    expect(slot?.hasAttribute('data-right-sidebar-panel')).toBe(false)
    expect(container.querySelectorAll('[data-plugin-panel-surface]')).toHaveLength(1)

    // Each tab key has its own frame; nothing is shared between plugins.
    expect(webviewOf(container, KEPT_TOO)).not.toBe(webviewOf(container, KEPT))
    expect(container.querySelectorAll('webview')).toHaveLength(2)

    await show(KEPT)
    expect(slot?.style.display).toBe('')
    expect(slot?.inert).toBe(false)
    expect(slot?.hasAttribute('aria-hidden')).toBe(false)
  })

  it('keeps one hidden panel: showing a third evicts the one hidden longest ago', async () => {
    const { container, show } = mount(KEPT)
    await settle()
    await show(KEPT_TOO)
    const second = webviewOf(container, KEPT_TOO)
    await show(PLAIN)

    expect(webviewOf(container, KEPT)).toBeNull()
    expect(webviewOf(container, KEPT_TOO)).toBe(second)
  })

  it('moves focus out of a frame before hiding it', async () => {
    const { container, show } = mount(KEPT)
    await settle()
    const frame = frameOf(container, KEPT)
    frame.tabIndex = 0
    frame.focus()
    expect(document.activeElement).toBe(frame)

    await show(null)
    expect(document.activeElement).not.toBe(frame)
    // While hidden, focus that lands in it anyway is handed straight back.
    frame.focus()
    expect(document.activeElement).not.toBe(frame)
  })

  it('closes a hidden panel whose guest goes away, and loads it fresh when shown', async () => {
    const { container, show } = mount(KEPT)
    await settle()
    const frame = webviewOf(container, KEPT)
    await show(null)
    await act(async () => {
      frame?.dispatchEvent(new Event('destroyed'))
    })
    await settle()
    expect(webviewOf(container, KEPT)).toBeNull()

    await show(KEPT)
    expect(webviewOf(container, KEPT)).not.toBeNull()
    expect(webviewOf(container, KEPT)).not.toBe(frame)
  })

  it('does not keep a panel that failed to load', async () => {
    entryFails.add('samples.kept')
    const { container, show } = mount(KEPT)
    await settle()
    expect(container.textContent).toContain('could not be loaded')
    await show(null)
    expect(container.firstElementChild?.childElementCount).toBe(0)
  })

  it('remounts a suspended panel when it is picked again', async () => {
    const { container, show } = mount(KEPT)
    await settle()
    vi.useFakeTimers()
    await act(async () => {
      webviewOf(container, KEPT)?.dispatchEvent(new Event('dom-ready'))
    })
    // `send` reaches no page here, so the first ping goes unanswered and the panel is suspended.
    await act(async () => {
      vi.advanceTimersByTime(PANEL_WATCHDOG_PONG_TIMEOUT_MS)
    })
    expect(container.textContent).toContain('stopped responding')
    vi.useRealTimers()

    await show(KEPT_TOO)
    await show(KEPT)
    expect(container.textContent).not.toContain('stopped responding')
    expect(webviewOf(container, KEPT)).not.toBeNull()
  })

  it('lets a tab drag pass over the shown frame', async () => {
    const { container } = mount(KEPT)
    await settle()
    const frame = frameOf(container, KEPT)
    let release: () => void = () => {}
    act(() => {
      release = acquireWebviewsDragPassthrough()
    })
    expect(frame.style.pointerEvents).toBe('none')
    act(() => release())
    expect(frame.style.pointerEvents).toBe('')
  })
})
