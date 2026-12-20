import { tr, language } from '@ra2remake/view/mods/language.js'
import type { Client } from './client.js'
import { button, clock, element, input, say } from './client.js'
import type { Panel } from './panel.js'
import type { Scene } from './scene.js'
import { archiveError } from './archive.js'

export function bindPlayback(
  game: Client,
  panel: Panel,
  scene: Scene,
  reset: () => void,
  report: () => void,
) {
  const tape = game.match.replay
  const rail = element('transport')
  rail.hidden = !tape
  button('bot').hidden = !!tape || !!game.online
  button('files').textContent = tape ? tr('档案') : tr('存档')
  if (!tape) {
    // Drop handlers retaining the previous session after leaving a large replay.
    for (const id of ['rewind', 'stepBack', 'stepNext', 'jump', 'haltSeek', 'filmResult'])
      button(id).onclick = null
    input('timeline').onchange = input('timeline').oninput = input('timeline').onpointercancel = null
    element<HTMLFormElement>('jumpForm').onsubmit = null
    return
  }
  const timeline = input('timeline'),
    at = input('frameNumber')
  const position = element('position')
  const state = element('playbackState')
  const bar = element<HTMLProgressElement>('seekProgress')
  const progress = element<HTMLDialogElement>('seeking')
  const jump = element<HTMLDialogElement>('seekTo')
  let dragging = false,
    stopped = false,
    fault = false
  for (const field of [at, timeline]) {
    field.min = String(tape.first)
    field.max = String(tape.end)
  }
  const display = (tick: number) => {
    position.textContent = tr(
      '{0} / {1} · {2} 帧',
      clock(tick, game.rules.tickRate),
      clock(tape.end, game.rules.tickRate),
      tick,
    )
  }
  let last = ''
  state.title = ''
  function sync() {
    const key = language + ' ' + game.time + ' ' + game.paused + ' ' + fault + ' ' + dragging
    if (key === last) return
    if (!last.startsWith(language + ' ')) {
      button('files').textContent = tr('档案')
      at.title = timeline.title = tr('第 {0} 至 {1} 帧，拖动跳转', tape!.first, tape!.end)
    }
    last = key
    if (!dragging) {
      timeline.value = String(game.time)
      display(game.time)
    }
    state.textContent = fault
      ? tr('校验失败')
      : game.match.ended
        ? tr('已校验 · 结束')
        : game.paused
          ? tr('暂停')
          : tr('播放中')
    button('stepBack').disabled = game.time === tape!.first
    button('stepNext').disabled = game.match.ended || fault
    button('filmResult').hidden = fault || !game.view.info.outcome
    button('pause').disabled = fault || tape!.end === tape!.first
  }
  function fail(error: unknown) {
    fault = true
    game.paused = true
    const message = archiveError(error)
    state.title = message
    element('playbackError').hidden = false
    element('playbackError').textContent = message
    // Reconnect the view to a locally reached position, even if the failure
    // happened during a muted seek after revoking the old subscriptions.
    game.beginSeek(Math.max(tape!.first, game.time - 1), true)
    game.finishSeek()
    reset()
    say(tr('录像校验失败，已暂停。'), true)
    sync()
  }
  async function seek(target: number, play = false) {
    if (progress.open || !Number.isSafeInteger(target) || target < tape!.first || target > tape!.end)
      return
    last = ''
    dragging = false
    stopped = false
    game.paused = true
    reset()
    try {
      if (target === game.time + 1 && !fault) {
        game.match.bookmark(game.saveNotes())
        game.advance()
      } else if (target !== game.time || fault) {
        game.beginSeek(target, fault)
        bar.max = Math.max(1, target - game.time)
        const from = game.time
        const end = () => {
          stopped = true
        }
        progress.oncancel = end
        button('haltSeek').onclick = end
        while (game.time < target && !stopped) {
          const until = performance.now() + 22
          do game.seekTick()
          while (game.time < target && performance.now() < until)
          if (game.time < target) {
            if (!progress.open) progress.showModal()
            bar.value = game.time - from
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
          }
        }
        game.finishSeek()
      }
      fault = false
      state.title = ''
      element('playbackError').hidden = true
      game.paused = !(play && !game.match.ended)
    } catch (error) {
      fail(error)
    } finally {
      if (progress.open) progress.close()
      progress.oncancel = button('haltSeek').onclick = null
      reset()
      panel.sync()
      scene.draw(1)
      scene.canvas.focus()
      sync()
    }
  }
  button('pause').onclick = () => {
    if (game.match.ended) void seek(tape.first, true)
    else {
      game.paused = !game.paused
      panel.sync()
      sync()
    }
  }
  button('rewind').onclick = () => void seek(tape.first)
  button('stepBack').onclick = () => void seek(game.time - 1)
  button('stepNext').onclick = () => void seek(game.time + 1)
  button('filmResult').onclick = report
  button('jump').onclick = () => {
    at.value = String(game.time)
    jump.showModal()
    at.select()
  }
  element<HTMLFormElement>('jumpForm').onsubmit = (e) => {
    e.preventDefault()
    jump.close()
    void seek(at.valueAsNumber)
  }
  timeline.oninput = () => {
    last = ''
    dragging = true
    game.paused = true
    display(timeline.valueAsNumber)
  }
  timeline.onchange = () => void seek(timeline.valueAsNumber)
  timeline.onpointercancel = () => {
    dragging = false
    sync()
  }
  sync()
  return { sync, fail }
}
