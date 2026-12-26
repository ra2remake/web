import { tr } from '@ra2remake/view/mods/language.js'

// Screen space is rotated clockwise only for the portrait fallback. Native
// landscape already reports pointer coordinates in the game's coordinate space.
export function canvasPoint(canvas: HTMLCanvasElement, event: MouseEvent) {
  const box = canvas.getBoundingClientRect()
  return document.documentElement.classList.contains('sideways')
    ? { x: event.clientY - box.top, y: box.right - event.clientX }
    : { x: event.clientX - box.left, y: event.clientY - box.top }
}

export const touchScreen = () => matchMedia('(any-pointer: coarse)')

export function displayModes() {
  const root = document.documentElement
  const portrait = matchMedia('(orientation: portrait)')
  const touch = touchScreen()
  const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)')
  const orientation = screen.orientation as ScreenOrientation & {
    lock?: (mode: 'landscape') => Promise<void>
  }
  const doc = document as Document & {
    webkitFullscreenElement?: Element
    webkitExitFullscreen?: () => Promise<void>
  }
  const request =
    root.requestFullscreen ??
    (root as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> }).webkitRequestFullscreen
  const full = () => !!(doc.fullscreenElement || doc.webkitFullscreenElement)
  let landscape = false
  let locked = false
  let pendingEntry = false
  const notice = document.createElement('div')
  notice.id = 'displayNotice'
  notice.setAttribute('role', 'status')
  notice.hidden = true
  document.body.append(notice)
  let dismiss = 0
  async function toggleFullscreen() {
    pendingEntry = false
    try {
      if (full()) {
        await (doc.exitFullscreen ?? doc.webkitExitFullscreen!).call(doc)
      } else {
        if (!request) throw new Error('Fullscreen unavailable')
        await request.call(root)
      }
    } catch {
      notice.textContent = tr('浏览器未允许全屏。可尝试从主屏幕打开游戏。')
      notice.hidden = false
      clearTimeout(dismiss)
      dismiss = window.setTimeout(() => {
        notice.hidden = true
      }, 4500)
    }
  }
  const controls = Array.from(document.querySelectorAll('.displayModes'), (group) => {
    const turn = document.createElement('button')
    const expand = document.createElement('button')
    turn.className = 'rotateScreen'
    expand.className = 'fullscreen'
    turn.type = expand.type = 'button'
    turn.onclick = () => {
      pendingEntry = false
      landscape = !landscape
      refresh()
    }
    expand.onclick = toggleFullscreen
    group.append(turn, expand)
    return { turn, expand }
  })
  function refresh() {
    const rotate = landscape && portrait.matches
    const changed = root.classList.contains('sideways') !== rotate
    root.classList.toggle('sideways', rotate)
    for (const { turn, expand } of controls) {
      turn.hidden = !portrait.matches || (!touch.matches && !rotate)
      turn.textContent = rotate ? tr('竖屏') : tr('横屏')
      turn.setAttribute('aria-pressed', String(rotate))
      expand.hidden = standalone.matches && !full()
      expand.title = full() ? tr('退出全屏') : tr('全屏')
      expand.textContent = expand.title
      expand.setAttribute('aria-pressed', String(full()))
    }
    if (changed) window.dispatchEvent(new Event('resize'))
  }
  async function fullscreenChanged() {
    notice.hidden = true
    landscape = full() && touch.matches
    refresh()
    if (!full()) {
      if (locked) orientation.unlock()
      locked = false
    } else if (touch.matches && orientation?.lock) {
      try {
        await orientation.lock('landscape')
        if (full()) locked = true
        else orientation.unlock()
      } catch {
        // Some browsers expose lock() but reject it on HTTP or on tablets.
        // Keep the CSS fallback until the player turns the device.
      }
    }
  }
  document.addEventListener(
    'onfullscreenchange' in document ? 'fullscreenchange' : 'webkitfullscreenchange',
    fullscreenChanged,
  )
  for (const query of [portrait, touch, standalone]) query.addEventListener('change', refresh)
  function enterBattle() {
    if (!touch.matches) return
    landscape = true
    refresh()
    if (full() || standalone.matches) return
    // Network guests and direct links may start without transient activation.
    // Wait for a real touch in that case, never re-enter after a manual exit.
    pendingEntry = !!request && navigator.userActivation?.isActive === false
    if (!pendingEntry) void toggleFullscreen()
  }
  document.addEventListener('pointerup', (e) => {
    if (
      !pendingEntry ||
      document.body.dataset.page !== 'battle' ||
      !(e.target instanceof Element) ||
      !e.target.closest('#screen')
    )
      return
    void toggleFullscreen()
  })
  refresh()
  return { refresh, enterBattle }
}
