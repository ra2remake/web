import { tr } from '@ra2remake/view/mods/language.js'
import { interaction } from './plans.js'
import { reply, announce } from './feedback.js'
import type { Response } from './feedback.js'
import {
  allied,
  building,
  ring,
  canCharge,
  canDisguiseAs,
  canTarget,
  canReachGround,
  unitLane,
} from '@ra2remake/engine/modules/tactics/api.js'
import type { Point, Row } from '@ra2remake/engine/modules/tactics/api.js'
import { knownPassable } from '@ra2remake/engine/apps/briefing.js'
import { button, element, say } from './client.js'
import type { Client } from './client.js'
import type { Scene } from './scene.js'
import { boxDrag } from './land.js'
import { canvasPoint } from './display.js'
import { TouchInput } from './touch.js'
import type { Panel } from './panel.js'

// Capture only after crossing the drag threshold. A stationary pointer
// still clicks the original product, including its nested icon.
export function catalogDrag(grid: HTMLElement, signal: AbortSignal) {
  let drag: { id: number; x: number; y: number; top: number } | undefined
  let moved = false
  const opts = { capture: true, signal }
  grid.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0 || !e.isPrimary) return
      moved = false
      if (e.pointerType === 'touch' || e.clientX >= grid.getBoundingClientRect().left + grid.clientWidth)
        return
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, top: grid.scrollTop }
    },
    opts,
  )
  const update = (e: PointerEvent) => {
    if (!drag || drag.id !== e.pointerId) return
    const dy = e.clientY - drag.y
    if (!moved && Math.hypot(e.clientX - drag.x, dy) < 4) return
    if (!moved && e.buttons === 1) grid.setPointerCapture(e.pointerId)
    moved = true
    grid.scrollTop = drag.top - dy
  }
  window.addEventListener('pointermove', update, opts)
  window.addEventListener(
    'pointerup',
    (e) => {
      if (e.pointerId !== drag?.id) return
      update(e)
      drag = undefined
    },
    opts,
  )
  const cancel = () => {
    drag = undefined
  }
  window.addEventListener('pointercancel', cancel, opts)
  window.addEventListener('blur', cancel, opts)
  grid.addEventListener('dragstart', (e) => e.preventDefault(), opts)
  grid.addEventListener(
    'click',
    (e) => {
      if (moved && e.detail !== 0) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    },
    opts,
  )
}

// Some browsers expose a cancelable history traversal after a right drag.
// Keep keyboard and toolbar navigation available outside that short gesture.
function guardGestures(canvas: HTMLCanvasElement, signal: AbortSignal) {
  const opts = { signal, capture: true }
  const active = () => document.body.dataset.page === 'battle' && !document.querySelector('dialog[open]')
  window.addEventListener(
    'contextmenu',
    (e) => {
      if (active()) e.preventDefault()
    },
    opts,
  )
  for (const event of ['mousedown', 'mouseup', 'auxclick'] as const) {
    window.addEventListener(
      event,
      (e: MouseEvent) => {
        if (e.button >= 2 && active()) e.preventDefault()
      },
      opts,
    )
  }
  window.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && active()) e.preventDefault()
    },
    { ...opts, passive: false },
  )
  const navigation = (window as Window & { navigation?: EventTarget }).navigation
  if (!navigation) return
  let start: number | undefined,
    guardUntil = 0
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      start = e.button === 2 ? e.clientX : undefined
    },
    opts,
  )
  const track = (e: PointerEvent) => {
    if (start !== undefined && Math.abs(e.clientX - start) >= 8) {
      guardUntil = performance.now() + 400
      e.preventDefault()
    }
    if (e.type !== 'pointermove') start = undefined
  }
  for (const event of ['pointermove', 'pointerup', 'pointercancel'] as const)
    canvas.addEventListener(event, track, opts)
  navigation.addEventListener(
    'navigate',
    (event) => {
      if (
        event.cancelable &&
        'navigationType' in event &&
        event.navigationType === 'traverse' &&
        performance.now() < guardUntil &&
        active()
      )
        event.preventDefault()
    },
    opts,
  )
}
export class Controls {
  private readonly touch: TouchInput
  private readonly abort = new AbortController()
  private readonly keys = new Set<string>()
  private panning = false
  private pan: Point | undefined
  private marker: Point | undefined
  private last = 0
  private lastId = 0
  private ctrl = false
  private alt = false
  private shift = false
  private lastCursor = ''
  private lastType = 0
  constructor(
    private readonly g: Client,
    private readonly scene: Scene,
    private readonly panel: Panel,
  ) {
    const { canvas, land } = scene
    const opts = { signal: this.abort.signal }
    const at = (e: MouseEvent) => canvasPoint(canvas, e)
    const finishPlan = () => {
      const skipped = g.drafts.finish(
        document.body.dataset.page === 'battle' && !document.querySelector('dialog[open]')
          ? g
          : undefined,
      )
      if (skipped) say(tr('目标已不可见，跳过 {0} 步规划指令', skipped), true)
    }
    this.touch = new TouchInput(
      g,
      scene,
      opts.signal,
      () => {
        panel.sync()
        this.update()
      },
      finishPlan,
      (p) => this.place(p),
    )
    canvas.addEventListener('lostpointercapture', (e) => this.touch.cancel(e.pointerId), opts)
    let scroll: { at: Point; drag: boolean } | undefined
    const form = element<HTMLFormElement>('beaconForm'),
      message = element<HTMLInputElement>('beaconText')
    const closeMarker = () => {
      form.hidden = true
      message.value = ''
      this.marker = undefined
      canvas.focus()
    }
    form.hidden = true
    message.value = ''
    form.addEventListener(
      'submit',
      (e) => {
        e.preventDefault()
        if (this.marker) g.signals.place(this.marker, message.value)
        closeMarker()
      },
      opts,
    )
    message.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          closeMarker()
        }
      },
      opts,
    )
    opts.signal.addEventListener('abort', () => {
      form.hidden = true
    })
    guardGestures(canvas, opts.signal)
    catalogDrag(element('catalog'), opts.signal)
    const clickSound = (e: Event) => {
      const item =
        e.target instanceof Element &&
        e.target.closest<HTMLButtonElement>('header button, main button, #transport button')
      if (!item || document.body.dataset.page !== 'battle') return
      const disabled = item.matches(':disabled')
      // Disabled buttons never dispatch a click. Other buttons use click
      // so keyboard activation works and scrolling the catalog stays quiet.
      if (e.type === 'pointerdown' ? !disabled : disabled) return
      const alternate = e.type === 'contextmenu'
      if (alternate && !item.matches('.product[data-type], .job')) return
      const invalid =
        disabled ||
        (alternate
          ? item.hasAttribute('data-type') && !item.hasAttribute('data-queued')
          : item.getAttribute('aria-disabled') === 'true') ||
        (item.classList.contains('product') && (g.auto || g.observer || g.match.ended))
      if (item.dataset.blocked) say(item.dataset.blocked, true)
      g.sound(invalid ? 'menuscold' : item.closest('#tabs') ? 'menutab' : 'menuclick', {
        bus: 'ui',
        cooldown: 0,
      })
    }
    for (const event of ['pointerdown', 'click', 'contextmenu'])
      document.addEventListener(event, clickSound, { ...opts, capture: true })
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (!form.hidden) closeMarker()
        canvas.focus({ preventScroll: true })
        e.preventDefault()
        if (e.pointerType === 'touch') {
          if (e.isTrusted) canvas.setPointerCapture(e.pointerId)
          this.touch.down(e.pointerId, at(e))
          return
        }
        g.blueprint = undefined
        if (e.button === 0 && g.tool === 'select') {
          const b = g.signals.hit(land, at(e))
          if (b) {
            g.signals.selected = b.id
            g.selected.clear()
            panel.sync()
            return
          }
        }
        g.signals.selected = 0
        if (e.isTrusted) canvas.setPointerCapture(e.pointerId)
        scene.pointer = at(e)
        if (e.button === 1) {
          this.pan = at(e)
          return
        }
        if (e.button === 2) {
          scene.drag = undefined
          scroll = { at: at(e), drag: false }
        } else if (e.button === 0) {
          if (g.tool === 'select') scene.drag = at(e)
          else
            this.order(
              at(e),
              e.ctrlKey && !e.shiftKey,
              e.ctrlKey && e.shiftKey ? 'advance' : undefined,
              e.altKey,
            )
        }
        this.cursor()
        panel.sync()
      },
      opts,
    )
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType === 'touch') return this.touch.move(e.pointerId, at(e))
        const p = (scene.pointer = at(e))
        if (scroll && (scroll.drag || boxDrag(p, scroll.at))) {
          this.manualCamera()
          land.pan((2.25 * (p.x - scroll.at.x)) / land.zoom, (2.25 * (p.y - scroll.at.y)) / land.zoom)
          scroll = { at: p, drag: true }
          this.panning = true
        }
        if (this.pan) {
          this.manualCamera()
          land.pan((this.pan.x - p.x) / land.zoom, (this.pan.y - p.y) / land.zoom)
          this.pan = p
        }
        this.ctrl = e.ctrlKey
        this.alt = e.altKey
        this.shift = e.shiftKey
        this.cursor()
      },
      opts,
    )
    canvas.addEventListener(
      'pointerleave',
      () => {
        scene.pointer = undefined
      },
      opts,
    )
    canvas.addEventListener(
      'pointercancel',
      (e) => {
        this.touch.cancel(e.pointerId)
        scene.drag = undefined
        this.pan = undefined
        scroll = undefined
        this.panning = false
        this.cursor()
      },
      opts,
    )
    canvas.addEventListener(
      'pointerup',
      (e) => {
        if (e.button === 2 && scroll) {
          if (!scroll.drag && !boxDrag(at(e), scroll.at)) {
            if (g.tool === 'select') g.selected.clear()
            g.cancel()
            this.lastId = 0
            this.cursor()
            panel.sync()
          }
          scroll = undefined
          this.panning = false
          this.cursor()
        }
        if (e.button === 1) this.pan = undefined
        const up = at(e)
        const touch = e.pointerType === 'touch'
        const from = touch ? this.touch.up(e.pointerId, up) : scene.drag
        if (e.button !== 0 || !from) return
        const box = boxDrag(up, from)
        scene.drag = undefined
        if (touch) {
          g.signals.selected = 0
          if (g.tool !== 'select') {
            if (!box) this.order(up)
            panel.sync()
            this.cursor()
            return
          }
          const marker = !box && g.signals.hit(land, from)
          if (marker) {
            g.signals.selected = marker.id
            g.selected.clear()
            panel.sync()
            return
          }
        }
        const p = box ? up : from,
          hit = scene.pick(p)
        if (!box && (!e.shiftKey || e.ctrlKey)) {
          const act = this.intent(p, e.ctrlKey, e.shiftKey, e.altKey)
          if (act === 'deploy') {
            g.command('deploy')
            this.lastId = 0
            panel.sync()
            return
          }
          if (act !== 'select' && act !== 'arrow') {
            if (act !== 'denied' && !act.startsWith('no-'))
              this.order(p, e.ctrlKey && !e.shiftKey, act, e.altKey)
            else if (act.startsWith('no-')) g.sound('menuscold', { bus: 'ui' })
            else
              say(
                g.owned.every((u) => u.combat?.phasing) ? tr('超时空传送冷却中') : tr('无法攻击该目标'),
                true,
              )
            this.lastId = 0
            panel.sync()
            this.cursor()
            return
          }
        }
        const picked = box ? scene.box(from, p) : undefined
        if (picked && !picked.length) {
          this.lastId = 0
          return
        }
        if (!e.shiftKey) g.selected.clear()
        if (picked) for (const id of picked) g.selected.add(id)
        else if (hit && !g.tag(hit.type, 'unselectable')) {
          if (e.shiftKey && g.selected.has(hit.id)) g.selected.delete(hit.id)
          else g.selected.add(hit.id)
          if (hit.own && hit.id === this.lastId && performance.now() - this.last < 345) {
            if (!building(g.catalog[hit.type]!)) {
              for (const r of g.view.rows)
                if (r.own && r.type === hit.type && land.inView(land.iso(r), 0)) g.selected.add(r.id)
            }
          }
          this.lastId = hit.id
          this.last = performance.now()
        }
        reply(g, 'select', hit?.own && !box && g.selected.has(hit.id) ? [hit] : g.owned)
        panel.sync()
      },
      opts,
    )
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) land.scale(at(e), e.deltaY < 0 ? 0.125 : -0.125)
      },
      { ...opts, passive: false },
    )
    const radar = element<HTMLCanvasElement>('radar')
    let radarDrag = false
    for (const event of ['pointerup', 'pointercancel', 'pointerleave'])
      radar.addEventListener(
        event,
        () => {
          radarDrag = false
        },
        opts,
      )
    radar.addEventListener(
      'pointerdown',
      (e) => {
        radarDrag = false
        if (!g.budget.radar || g.budget.storm === 'active') return
        if (e.button === 2) {
          if (g.tool === 'select') g.selected.clear()
          g.cancel()
          panel.sync()
          return
        }
        if (e.button !== 0) return
        const point = canvasPoint(radar, e)
        if (
          !g.auto &&
          !g.observer &&
          !(e.pointerType === 'touch' && this.touch.watching) &&
          !g.match.ended &&
          (g.owned.length || g.tool === 'special' || g.tool === 'beacon') &&
          g.tool !== 'place'
        ) {
          const { p, hit } = land.radarTarget(point)
          const cell = land.pick(p)
          if (
            !hit &&
            (cell.x < 0 || cell.y < 0 || cell.x >= g.rules.map.width || cell.y >= g.rules.map.height)
          )
            return
          const action = this.intent(p, e.ctrlKey, e.shiftKey, e.altKey, hit ?? null)
          if (action === 'denied' || action.startsWith('no-')) g.sound('menuscold', { bus: 'ui' })
          else if (action !== 'select' && action !== 'arrow' && action !== 'deploy')
            this.order(p, e.ctrlKey && !e.shiftKey, action, e.altKey, hit ?? null)
          panel.sync()
          return
        }
        this.manualCamera()
        radarDrag = true
        land.radarFocus(point)
      },
      opts,
    )
    radar.addEventListener(
      'pointermove',
      (e) => {
        if (radarDrag && g.budget.radar && g.budget.storm !== 'active' && e.buttons === 1)
          land.radarFocus(canvasPoint(radar, e))
      },
      opts,
    )
    window.addEventListener(
      'keydown',
      (e) => {
        this.ctrl = e.ctrlKey
        this.alt = e.altKey
        this.shift = e.shiftKey
        if (e.code === 'ShiftLeft') panel.leftShift = true
        if (e.code === 'ControlLeft') panel.leftCtrl = true
        if (
          e.key === 'Alt' &&
          document.body.dataset.page === 'battle' &&
          !document.querySelector('dialog[open]')
        )
          e.preventDefault()
        this.key(e)
        this.cursor()
      },
      opts,
    )
    window.addEventListener(
      'keyup',
      (e) => {
        this.ctrl = e.ctrlKey
        this.alt = e.altKey
        this.shift = e.shiftKey
        if (e.code === 'ShiftLeft') panel.leftShift = false
        if (e.code === 'ControlLeft') panel.leftCtrl = false
        if ((e.key.toLowerCase() === 'z' || e.code === 'KeyZ') && g.drafts.active) {
          finishPlan()
          panel.sync()
        }
        this.keys.delete(e.key)
        this.cursor()
      },
      opts,
    )
    window.addEventListener(
      'blur',
      () => {
        this.keys.clear()
        this.touch.reset()
        scroll = undefined
        this.panning = false
        if (g.drafts.active) {
          g.drafts.finish()
          say(tr('窗口失去焦点，未提交的规划已取消'))
        }
        panel.leftShift = false
        panel.leftCtrl = false
        this.ctrl = this.alt = this.shift = false
        this.pan = undefined
      },
      opts,
    )
    window.addEventListener(
      'resize',
      () => {
        this.touch.reset()
        this.pan = undefined
        scroll = undefined
        this.panning = false
        land.resize()
        scene.draw()
      },
      opts,
    )
    button('repair').onclick = () => {
      g.selectTool('repair')
      panel.sync()
    }
    button('sell').onclick = () => {
      g.selectTool('sell')
      panel.sync()
    }
    button('home').onclick = () => this.home()
    button('pause').onclick = () => {
      if (g.match.ended) return element<HTMLDialogElement>('over').showModal()
      if (g.online) return
      g.paused = !g.paused
      panel.sync()
    }
    button('follow').onclick = () => {
      g.follow = !g.follow && !!g.choices.length
      say(g.follow ? tr('跟随选中单位') : tr('已关闭自动跟随'))
      panel.sync()
    }
  }
  private manualCamera() {
    if (!this.g.selected.size) this.g.follow = false
  }
  private home() {
    this.manualCamera()
    const g = this.g
    const base = g.view.rows.find((r) => r.own && (g.tag(r.type, 'yard') || g.tag(r.type, 'mcv')))
    this.scene.land.focus(base ?? g.home)
    if (base) {
      g.selected.clear()
      g.selected.add(base.id)
    }
    this.panel.sync()
  }
  private key(e: KeyboardEvent) {
    if (
      document.querySelector('dialog[open]') ||
      e.altKey ||
      e.metaKey ||
      !element('loading').hidden ||
      document.body.dataset.page !== 'battle'
    )
      return
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      (e.target instanceof HTMLSelectElement && (e.key.startsWith('Arrow') || e.key === 'Enter'))
    )
      return
    const key = e.key.toLowerCase(),
      g = this.g
    if (e.key.startsWith('Arrow')) {
      this.keys.add(e.key)
      e.preventDefault()
      return
    }
    if (/^(f(?:[5-9]|1[0-2])| |[0-9])$/.test(key)) e.preventDefault()
    if (e.repeat) return
    if (/^f(?:[5-9]|1[0-2])$/.test(key)) {
      g.signals.voice(Number(key.slice(1)) - 4)
      return
    }
    if (g.online && e.key === 'Enter') {
      e.preventDefault()
      button('networkChat').click()
      return
    }
    if (/^\d$/.test(key)) {
      g.group(key, e.ctrlKey)
    } else {
      if (e.ctrlKey) return
      const handlers: Record<string, () => void> = {
        ',': () => {
          if (g.match.replay) button('stepBack').click()
        },
        '.': () => {
          if (g.match.replay) button('stepNext').click()
        },
        q: () => this.panel.selectTab(0),
        w: () => this.panel.selectTab(1),
        e: () => this.panel.selectTab(2),
        r: () => this.panel.selectTab(3),
        t: () => this.panel.selectTab(4),
        y: () => this.panel.selectTab(5),
        z: () => g.drafts.start(g),
        x: () => g.scatter(),
        d: () => g.command('deploy'),
        a: () => g.selectTool('advance'),
        g: () => g.command('guard'),
        s: () => g.command('stop'),
        i: () => g.selectTool('rally'),
        p: () => button('pause').click(),
        u: () => g.command('return'),
        n: () => g.command('harvest'),
        v: () => {
          const types = new Set(g.owned.map((row) => row.type))
          const all = performance.now() - this.lastType < 450
          this.lastType = performance.now()
          for (const row of g.view.rows)
            if (
              row.own &&
              types.has(row.type) &&
              (all || this.scene.land.inView(this.scene.land.iso(row), 0))
            )
              g.selected.add(row.id)
        },
        k: () => g.selectTool('repair'),
        l: () => g.selectTool('sell'),
        ' ': () => {
          if (g.lastBattle) {
            this.manualCamera()
            this.scene.land.focus(g.lastBattle)
          } else say(tr('当前视角暂无交战'))
        },
        o: () => button('treeButton').click(),
        c: () => {
          if (!e.shiftKey) return g.signals.voice(0)
          g.signals.muted = !g.signals.muted
          say(g.signals.muted ? tr('已屏蔽欢呼与嘲讽') : tr('已开启欢呼与嘲讽'))
        },
        h: () => this.home(),
        b: () => {
          if (!g.signals.remove()) g.selectTool('beacon')
        },
        m: () => button('sound').click(),
        f: () => button('follow').click(),
        f1: () => button('help').click(),
        escape: () => {
          g.signals.selected = 0
          if (g.tool === 'select') g.selected.clear()
          g.cancel()
        },
      }
      if (!handlers[key]) return
      handlers[key]()
    }
    if (key === 'v') reply(g, 'select')
    e.preventDefault()
    this.panel.sync()
  }
  scroll(elapsed: number, fraction?: number) {
    let dx = Number(this.keys.has('ArrowRight')) - Number(this.keys.has('ArrowLeft'))
    let dy = Number(this.keys.has('ArrowDown')) - Number(this.keys.has('ArrowUp'))
    const { g, scene } = this
    if (g.follow) {
      const lead = g.choices[0]
      if (!lead) {
        g.follow = false
        this.panel.sync()
      } else {
        const sprite = scene.sprite(lead, fraction)
        scene.land.center = { x: sprite.pos.x, y: sprite.pos.y - sprite.lift }
        scene.land.bound()
        return
      }
    }
    const pointer = scene.pointer
    if (g.edgeScroll && pointer && !scene.drag && !this.pan && !this.panning) {
      if (pointer.x < 6) dx = -1
      if (pointer.x > scene.land.width - 6) dx = 1
      if (pointer.y < 6) dy = -1
      if (pointer.y > scene.land.height - 6) dy = 1
    }
    if (dx || dy) {
      this.manualCamera()
      scene.land.pan(
        (dx * elapsed * 0.0085 * g.scrollSpeed) / scene.land.zoom,
        (dy * elapsed * 0.0085 * g.scrollSpeed) / scene.land.zoom,
      )
      return
    }
  }
  private enter(unit: Row, hit: Row) {
    return interaction(this.g, unit, hit)
  }
  private disguiseTarget(hit: Row | undefined) {
    const g = this.g
    return !!hit && g.owned.some((u) => canDisguiseAs(g.rules, u, hit))
  }
  // One resolver drives both the mouse sprite and left-click dispatch.
  private intent(p: Point, force: boolean, shift: boolean, alt: boolean, radarHit?: Row | null): string {
    if (this.g.tool === 'force') force = true
    const { g, scene } = this,
      hit = radarHit === undefined ? scene.pick(p) : (radarHit ?? undefined),
      at = scene.land.pick(p)
    const select = hit && !g.tag(hit.type, 'unselectable') ? 'select' : 'arrow'
    if (g.auto || g.match.ended || (shift && !force)) return select
    if (g.tool === 'special') return g.catalog[g.row(g.launcher)?.type ?? '']?.special || 'attack'
    if (g.tool === 'repair')
      return hit?.own &&
        !hit.combat?.construction?.reverse &&
        hit.hp < hit.maxHp &&
        g.catalog[hit.type]?.repairable
        ? 'repair'
        : 'no-repair'
    if (g.tool === 'sell')
      return hit?.own && !hit.combat?.construction?.reverse && g.catalog[hit.type]?.sellable
        ? 'sell'
        : 'no-sell'
    if (g.tool === 'beacon') return 'beacon'
    if (g.tool === 'place') return 'arrow'
    const units = g.owned
    if (!units.length) return select
    if (units.every((u) => u.combat?.phasing))
      return hit && !force && !alt && g.tool === 'select' ? select : 'denied'
    if (force && shift) return 'advance'
    const attackCursor = () =>
      hit && units.some((u) => u.id !== hit.id && g.tag(u.type, 'saboteur') && canTarget(g.rules, u, hit))
        ? 'dynamite'
        : hit &&
            building(g.catalog[hit.type]!) &&
            !g.tag(hit.type, 'c4-proof') &&
            units.some((u) => g.catalog[u.type]!.demolition && canTarget(g.rules, u, hit))
          ? 'c4'
          : 'attack'
    if (force)
      return hit && !units.some((u) => canTarget(g.rules, u, hit, true)) ? 'denied' : attackCursor()
    if (alt) return 'move'
    if (g.tool === 'advance') return 'advance'
    if (g.tool === 'move' || g.tool === 'rally') return 'move'
    if (hit) {
      const product = g.catalog[hit.type]!
      if (units.some((u) => canCharge(g.rules, u, hit))) return 'attack'
      if (hit.combat?.attached === 'grapple' && units.some((u) => g.tag(u.type, 'dolphin')))
        return 'attack'
      if (
        hit.own &&
        units.length === 1 &&
        units[0]!.id === hit.id &&
        ((unitLane(product) && !hit.own.status?.primary) ||
          (!building(product) && product.deploy) ||
          product.alternate ||
          g.tag(hit.type, 'deployable') ||
          hit.combat?.passengers)
      )
        return 'deploy'
      if (this.disguiseTarget(hit)) return 'disguise'
      if (attackCursor() === 'dynamite') return 'dynamite'
      for (const unit of units) {
        const action = this.enter(unit, hit)
        if (action === 'sabotage') return 'dynamite'
        if (action === 'capture' && !hit.owner && hit.hp >= hit.maxHp && !g.tag(hit.type, 'tech-site'))
          return 'no-repair'
        if (action === 'capture' || action === 'spy') return 'enter'
        if (action === 'defuse') return 'defuse'
        if (action === 'bridge' || action === 'repair') return 'repair-move'
        if (action === 'repair-vehicle') return 'repair'
        if (action) return 'enter'
      }
      if (building(product) && units.every((u) => g.tag(u.type, 'engineer'))) {
        if (!hit.owner || allied(g.rules, g.player, hit.owner)) {
          if (hit.hp >= hit.maxHp) return 'no-repair'
        } else if (!product.capturable) return 'no-enter'
      }
      if (
        (hit.owner ||
          g.tag(hit.type, 'repairhut') ||
          hit.type === 'camisc01' ||
          hit.type === 'camisc02') &&
        !allied(g.rules, g.player, hit.owner) &&
        units.some((u) => canTarget(g.rules, u, hit))
      )
        return attackCursor()
      if (!hit.owner && units.some((u) => !building(g.catalog[u.type]!))) return 'redirect'
      return select
    }
    const key = at.y * g.rules.map.width + at.x
    if (
      (!g.shroud || g.remembers(key) || g.sees(key)) &&
      g.knownOre.has(key) &&
      units.some((u) => g.catalog[u.type]?.worker || (g.tag(u.type, 'miner') && !g.tag(u.type, 'worker')))
    )
      return 'service'
    if (units.some((u) => g.canRally(u) || g.canPack(u))) return 'move'
    if (!units.some((u) => !building(g.catalog[u.type]!))) return 'arrow'
    if (g.shroud && !g.remembers(key) && !g.sees(key)) return 'move'
    return units.some((u) =>
      knownPassable(
        g.rules,
        g.rules.units[u.type]!.movement,
        at,
        g.broken,
        g.catalog[u.type]!.group === 'vehicle',
      ),
    )
      ? 'move'
      : 'redirect'
  }
  update() {
    this.touch.sync()
    this.cursor()
  }
  cursor() {
    const { g, scene } = this,
      p = scene.pointer
    const intent = this.panning ? 'pan' : p ? this.intent(p, this.ctrl, this.shift, this.alt) : 'arrow'
    let key = intent === 'redirect' ? 'denied' : intent === 'disguise' ? 'attack' : intent
    if (intent === 'attack' && p && g.tool !== 'special') {
      const hit = scene.pick(p),
        at = scene.land.pick(p)
      if (
        !g.owned.some((u) =>
          hit ? canTarget(g.rules, u, hit, this.ctrl, true) : canReachGround(g.rules, u, at),
        )
      )
        key = 'pursue'
    }
    const css = this.pan
      ? 'grabbing'
      : ((g.classicCursor
          ? g.sprites.cursor(
              key === 'repair-move' ? 'service' : key === 'service' ? 'attack' : key,
              Math.floor(g.time / 2),
            )
          : undefined) ??
        (key === 'arrow'
          ? 'default'
          : key === 'pan'
            ? 'grabbing'
            : key === 'select'
              ? 'pointer'
              : key === 'denied' || key.startsWith('no-')
                ? 'not-allowed'
                : 'crosshair'))
    const cursor = key === 'service' ? 'attack' : key
    if (scene.canvas.dataset.cursor !== cursor) scene.canvas.dataset.cursor = cursor
    if (css !== this.lastCursor) {
      scene.canvas.style.cursor = css
      this.lastCursor = css
    }
  }
  private place(at: Point) {
    const { g, scene } = this
    const site = scene.site(at)
    if (!site.valid) {
      say(tr('需要靠近基地的平整空地'), true)
      announce(g, 'cannotdeployhere')
      return
    }
    g.send('build:place', { ...site.point, type: g.build })
    g.cancel()
  }
  private order(p: Point, force = false, action?: string, alt = false, radarHit?: Row | null) {
    if (this.g.tool === 'force') force = true
    const { g, scene } = this,
      hit = radarHit === undefined ? scene.pick(p) : (radarHit ?? undefined),
      at = action === 'redirect' && hit ? { x: hit.x, y: hit.y } : scene.land.pick(p)
    if (g.tool === 'beacon') {
      g.cancel()
      if (at.x < 0 || at.y < 0 || at.x >= g.rules.map.width || at.y >= g.rules.map.height) return
      this.marker = at
      element('beaconForm').hidden = false
      element<HTMLInputElement>('beaconText').focus()
      return
    }
    if (g.tool === 'place') return this.place(at)
    if (g.tool === 'repair' || g.tool === 'sell') {
      if (hit?.own) {
        if (hit.combat?.construction?.reverse) return
        if (g.tool === 'repair' && (!g.catalog[hit.type]!.repairable || hit.hp >= hit.maxHp)) return
        g.send('order:' + g.tool, { entity: hit.id })
      } else say(tr('请选择己方建筑'))
      return
    }
    if (g.tool === 'special') {
      const actor = g.row(g.launcher)
      if (!actor) {
        g.cancel()
        return
      }
      if (g.catalog[actor.type]!.special === 'teleport' && !g.origin) {
        g.origin = at
        g.originTick = g.time
        say(tr('选择传送目的地'))
        return
      }
      g.send('order:special', {
        entity: actor.id,
        ...at,
        ...(g.origin ? { fromX: g.origin.x, fromY: g.origin.y } : {}),
      })
      g.cancel()
      return
    }
    const units = g.owned
    if (!units.length) {
      g.cancel()
      return
    }
    const advancing = action === 'advance' || g.tool === 'advance'
    const obstacle = force && !hit ? scene.obstacle(p, at) : undefined
    const ore = action === 'service'
    const around = action === 'redirect' && hit ? g.catalog[hit.type] : undefined
    const positions = around
      ? [...ring(at, around.width, around.height), ...ring(at, around.width, around.height, 2)]
      : [at, ...ring(at), ...ring(at, 1, 1, 2), ...ring(at, 1, 1, 3), ...ring(at, 1, 1, 4)]
    const reserved = new Set<Point>()
    let hostile = false
    let response: Response | undefined
    const speakers: Row[] = []
    function confirm(r: Row, action: Response) {
      response ??= action
      if (response === action) speakers.push(r)
    }
    for (const u of units) {
      const entity = u.id,
        d = g.catalog[u.type]!
      if (u.combat?.phasing) continue
      if (force) {
        if (hit && !canTarget(g.rules, u, hit, true)) continue
        confirm(u, 'attack')
        if (hit && hit.id !== entity) g.send('order:attack', { entity, target: hit.id, force: true })
        else if (!hit)
          g.send('order:bombard', {
            entity,
            ...(obstacle ?? at),
            ...(obstacle ? { obstacle: true } : {}),
          })
        hostile = true
        continue
      }
      if (action === 'disguise') {
        if (hit && canDisguiseAs(g.rules, u, hit)) {
          confirm(u, 'special')
          g.send('order:disguise', { entity, target: hit.id })
        }
        continue
      }
      if (g.canPack(u) && (action === 'move' || g.tool === 'move' || alt)) {
        g.send('order:move', { entity, ...at })
        continue
      }
      if (alt) {
        if (building(d) || hit?.id === entity) continue
        confirm(u, 'move')
        if (hit) g.send('order:follow', { entity, target: hit.id })
        else g.send('order:move', { entity, ...at })
        continue
      }
      if (g.tool === 'rally' || (g.canRally(u) && action !== 'attack' && action !== 'c4')) {
        if (!g.canRally(u)) continue
        announce(g, 'newrallypointestablished')
        g.send('order:rally', { entity, ...at })
        continue
      }
      if (action === 'enter' || action === 'repair' || action === 'repair-move' || action === 'defuse') {
        const kind = hit && this.enter(u, hit)
        if (hit && kind) {
          confirm(
            u,
            kind === 'capture'
              ? 'capture'
              : kind === 'repair'
                ? 'move'
                : kind === 'spy' || kind === 'bridge'
                  ? 'special'
                  : 'enter',
          )
          g.send('order:enter', { entity, target: hit.id })
        }
        continue
      }
      if (
        g.tool === 'select' &&
        ore &&
        (g.catalog[u.type]?.worker || (g.tag(u.type, 'miner') && !g.tag(u.type, 'worker')))
      ) {
        confirm(u, 'harvest')
        g.send('order:harvest', { entity, ...at })
        continue
      }
      if (
        hit &&
        action !== 'redirect' &&
        (action === 'dynamite'
          ? g.tag(u.type, 'saboteur') && u.id !== hit.id
          : !allied(g.rules, g.player, hit.owner) ||
            canCharge(g.rules, u, hit) ||
            (hit.combat?.attached === 'grapple' && g.tag(u.type, 'dolphin'))) &&
        !advancing &&
        g.tool === 'select'
      ) {
        if (!canTarget(g.rules, u, hit)) continue
        confirm(u, 'attack')
        g.send('order:attack', { entity, target: hit.id })
        hostile = true
        continue
      }
      if (building(d)) continue
      const movement = g.rules.units[u.type]!.movement
      // Send the requested cell to the simulation for a reachability search.
      // Only fan out formations when the actual destination is traversable.
      const passable = (point: Point) =>
        knownPassable(g.rules, movement, point, g.broken, d.group === 'vehicle')
      // Approach the nearest accessible side, especially on large foundations.
      if (around) {
        const distance = (q: Point) => (u.x - q.x) ** 2 + (u.y - q.y) ** 2
        const ringOf = (q: Point) =>
          Math.max(at.x - q.x, q.x - at.x - around.width + 1, at.y - q.y, q.y - at.y - around.height + 1)
        positions.sort((a, b) => ringOf(a) - ringOf(b) || distance(a) - distance(b))
      }
      const tile =
        !around && !passable(at)
          ? at
          : (positions.find((point) => !reserved.has(point) && passable(point)) ?? at)
      reserved.add(tile)
      confirm(u, advancing && (!hit || canTarget(g.rules, u, hit)) ? 'attack' : 'move')
      g.send(advancing ? 'order:advance' : 'order:move', { entity, ...tile })
    }
    scene.mark(obstacle ?? at, hostile ? '#ff6344' : '#98ff63')
    if (response) reply(g, response, speakers, hit)
    g.cancel()
  }
  close() {
    this.abort.abort()
  }
}
