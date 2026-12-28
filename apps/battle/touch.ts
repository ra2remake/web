import { building, type Point } from '@ra2remake/engine/modules/tactics/api.js'
import { button, element, type Client } from './client.js'
import { reply } from './feedback.js'
import { touchScreen } from './display.js'
import { boxDrag } from './land.js'
import type { Scene } from './scene.js'

const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const span = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

// A touch command is only committed on release. Once a second finger has
// landed, neither finger can submit the original tap or selection rectangle.
export class TouchInput {
  private readonly points = new Map<number, Point>()
  private start: Point | undefined
  private observe = false
  private readonly coarse = touchScreen()
  private readonly view = button('touchObserve')
  private readonly command = button('touchCommand')
  private readonly confirm = button('touchConfirm')
  private readonly orders = element('touchOrders')
  private readonly advance = button('touchAdvance')
  private readonly force = button('touchForce')
  private readonly plan = button('touchPlan')
  private readonly needsUnit = [
    this.advance,
    this.force,
    button('touchGuard'),
    button('touchScatter'),
    button('touchStop'),
  ]
  private previousTool = 'select'
  constructor(
    private readonly g: Client,
    private readonly scene: Scene,
    signal: AbortSignal,
    private readonly refresh: () => void,
    finish: () => void,
    place: (at: Point) => void,
  ) {
    const bind = (target: HTMLElement, action: () => void) =>
      target.addEventListener(
        'click',
        () => {
          if (this.locked) return
          this.reset()
          this.observe = target === this.view
          action()
          this.refresh()
        },
        { signal },
      )
    bind(this.view, () => {
      if (g.tool !== 'place') g.cancel()
    })
    bind(this.command, () => {})
    bind(this.advance, () => g.selectTool('advance'))
    bind(this.force, () => g.selectTool('force'))
    bind(button('touchGuard'), () => g.command('guard'))
    bind(button('touchScatter'), () => g.scatter())
    bind(button('touchStop'), () => g.command('stop'))
    bind(button('touchAll'), () => {
      g.cancel()
      g.signals.selected = 0
      g.selected.clear()
      for (const r of g.view.rows)
        if (r.own && !building(g.catalog[r.type]!) && !g.tag(r.type, 'unselectable')) g.selected.add(r.id)
      reply(g, 'select')
    })
    bind(this.plan, () => {
      if (g.drafts.active) finish()
      else g.drafts.start(g, true)
    })
    bind(button('touchCancel'), () => {
      if (g.tool === 'select') {
        if (g.drafts.active) g.drafts.finish()
        else g.selected.clear()
      }
      g.signals.selected = 0
      g.cancel()
    })
    bind(this.confirm, () => {
      if (g.tool === 'place' && g.blueprint) place(g.blueprint)
    })
    this.sync()
  }
  private get locked() {
    return this.g.auto || this.g.match.ended || this.g.budget.eliminated
  }
  get watching() {
    return this.observe || this.locked
  }
  sync() {
    if (!this.coarse.matches) return
    const { g, scene } = this
    const locked = this.locked
    if (locked) this.observe = true
    else if (g.tool !== this.previousTool && g.tool !== 'select') this.observe = false
    this.previousTool = g.tool
    if (this.orders.hidden !== locked) {
      this.orders.hidden = locked
      this.command.disabled = locked
      scene.land.resize()
    }
    const pressed = (b: HTMLButtonElement, on: boolean) => {
      if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on))
    }
    pressed(this.view, this.observe)
    pressed(this.command, !this.observe)
    pressed(this.advance, g.tool === 'advance')
    pressed(this.force, g.tool === 'force')
    pressed(this.plan, g.drafts.active)
    const disabled = !g.owned.some((r) => !building(g.catalog[r.type]!))
    for (const b of this.needsUnit) if (b.disabled !== disabled) b.disabled = disabled
    const at = g.blueprint
    if (!at || this.observe || g.tool !== 'place') {
      if (!this.confirm.hidden) this.confirm.hidden = true
      return
    }
    const { land } = scene
    const { x, y } = land.screen(land.iso(at))
    const show = x >= 0 && y >= 0 && x < land.width && y < land.height
    if (this.confirm.hidden === show) this.confirm.hidden = !show
    if (!show) return
    const valid = scene.site(at).valid
    if (this.confirm.disabled === valid) this.confirm.disabled = !valid
    const dx = Math.min(110, 70 * land.zoom)
    const w = this.confirm.offsetWidth,
      h = this.confirm.offsetHeight
    const left = x + dx + w + 6 <= land.width ? x + dx : x - dx - w
    this.confirm.style.left = Math.round(Math.max(60, Math.min(land.width - w - 6, left))) + 'px'
    this.confirm.style.top = Math.round(Math.max(5, Math.min(land.height - h - 5, y - h / 2))) + 'px'
  }
  reset() {
    this.points.clear()
    this.start = undefined
    this.scene.pointer = this.scene.drag = undefined
  }
  down(id: number, p: Point) {
    const { scene } = this
    this.points.set(id, p)
    this.start = this.points.size === 1 ? p : undefined
    scene.drag = !this.watching && this.g.tool === 'select' ? this.start : undefined
    scene.pointer = scene.drag
  }
  move(id: number, p: Point) {
    const old = this.points.get(id)
    if (!old) return
    const { scene, g } = this,
      { land } = scene
    this.points.set(id, p)
    if (this.points.size === 2) {
      const other = Array.from(this.points.entries()).find(([k]) => k !== id)![1]
      const from = midpoint(old, other),
        to = midpoint(p, other)
      const before = span(old, other),
        after = span(p, other)
      g.follow = false
      if (before > 4 && after > 4) land.scale(from, land.zoom * (after / before - 1))
      land.pan((from.x - to.x) / land.zoom, (from.y - to.y) / land.zoom)
    } else if (this.points.size === 1 && this.start) {
      if (this.watching) {
        g.follow = false
        land.pan((old.x - p.x) / land.zoom, (old.y - p.y) / land.zoom)
      } else if (scene.drag) scene.pointer = p
    }
  }
  up(id: number, p: Point) {
    if (!this.points.delete(id)) return
    const start = this.start
    this.start = undefined
    this.scene.pointer = this.scene.drag = undefined
    if (!start) return
    // Spectators can inspect a contact without leaving pan/zoom mode.
    // A second finger cancels start, and dragging never box-selects.
    if (this.watching) return this.g.observer && !boxDrag(start, p) ? p : undefined
    if (this.g.tool === 'place') {
      if (!boxDrag(start, p)) this.g.blueprint = this.scene.land.pick(p)
      this.refresh()
      return
    }
    return start
  }
  cancel(id: number) {
    if (this.points.has(id)) this.reset()
  }
}
