import { tr } from '@ra2remake/view/mods/language.js'
import { globalSound } from './feedback.js'
import {
  building,
  continuation,
  encodePlan,
  entryAction,
  maxPlanSteps,
  planStep,
} from '@ra2remake/engine/modules/tactics/api.js'
import type { Continuation, PlanStep, Point, Row } from '@ra2remake/engine/modules/tactics/api.js'
import type { PlayerIntent } from '@ra2remake/engine/packages/contracts/protocol.js'
import type { Client } from './client.js'
import type { Land } from './land.js'

function describe(r: Row) {
  return {
    id: r.id,
    type: r.type,
    owner: r.owner,
    hp: r.hp,
    lifted: r.combat?.lifted,
    passengers: r.combat?.passengers ?? 0,
    used: r.own?.status?.used,
    firstPassenger: r.own?.status?.firstPassenger,
    elite: r.combat?.rank === 2,
    ammo: r.own?.status?.ammo,
    links: r.own?.controllers,
    controlled: r.own?.status?.controlled,
    bomb: r.combat?.bomb,
  }
}
export function interaction(g: Client, unit: Row, hit: Row) {
  return entryAction(g.rules, describe(unit), describe(hit))
}
interface Draft {
  steps: PlanStep[]
  limit: Continuation
}

// Drafts are local to a human seat. In particular, selection is never the
// authority for who receives a plan when Z is released.
export class Drafts {
  private touch = false
  active = false
  readonly orders = new Map<number, Draft>()
  private total = 0
  private status() {
    const hud = document.getElementById('planStatus')!
    hud.hidden = !this.active
    if (this.active)
      hud.textContent = this.touch
        ? tr('规划中 · {0} 个单位 · {1} 步 · 再点规划模式执行', this.orders.size, this.total)
        : tr('规划指令　{0} 个单位 · {1} 步　松开 Z 执行', this.orders.size, this.total)
  }
  start(g: Client, touch = false) {
    if (this.active || g.auto || g.observer || g.match.ended || g.budget.eliminated) return
    this.active = true
    this.touch = touch
    globalSound(g, 'startplanningmode')
    this.status()
  }
  queue(g: Client, type: string, payload: PlayerIntent['payload']) {
    const r = typeof payload.entity === 'number' ? g.row(payload.entity) : undefined
    const step = planStep(type, payload)
    if (!step || !r?.own || r.combat?.lifted) return tr('该单位无法接受规划指令')
    const draft: Draft = this.orders.get(r.id) ?? { steps: [], limit: 'normal' }
    if (draft.steps.length >= maxPlanSteps) return tr('该单位的规划已满')
    if (draft.limit === 'last') return tr('已到最后一步，无法追加指令')
    const b = step.args.target ? g.row(step.args.target) : undefined
    draft.limit =
      draft.limit === 'passenger'
        ? 'last'
        : continuation(
            g.rules,
            r.type,
            step,
            b?.type,
            b && type === 'order:enter' ? interaction(g, r, b) : undefined,
          )
    draft.steps.push(step)
    this.orders.set(r.id, draft)
    this.total++
    this.status()
    return undefined
  }
  deployed(r: Row, initial: boolean) {
    let deployed = initial
    for (const step of this.orders.get(r.id)?.steps ?? []) {
      if (step.type === 'order:deploy') deployed = step.args.deployed ?? !deployed
      if (step.type === 'order:move' || step.type === 'order:advance') deployed = false
    }
    return deployed
  }
  finish(g?: Client) {
    if (!this.active) return 0
    this.active = false
    let skipped = 0
    if (g && !g.auto && !g.observer && !g.match.ended) {
      globalSound(g, 'endplanningmode')
      for (const [entity, draft] of this.orders) {
        if (!g.row(entity)?.own) continue
        // Time keeps running while Z is held. A lost contact must not
        // invalidate unrelated waypoints, or be sent as a hidden target.
        const visible = draft.steps.filter(({ args }) => !args.target || g.row(args.target))
        skipped += draft.steps.length - visible.length
        if (visible.length) g.send('order:plan', { entity, steps: encodePlan(visible) })
      }
    }
    this.orders.clear()
    this.total = 0
    this.status()
    return skipped
  }
}

function anchor(g: Client, land: Land, r: Row) {
  const d = g.catalog[r.type]!
  return land.iso(
    building(d) ? { x: r.x + Math.floor(d.width / 2), y: r.y + Math.floor(d.height / 2) } : r,
  )
}

export function drawPlans(c: CanvasRenderingContext2D, g: Client, land: Land, now: number) {
  const drafts = g.drafts
  const scale = 1 / land.zoom
  const route = (r: Row, steps: readonly PlanStep[], draft: boolean) => {
    let p = anchor(g, land, r)
    c.save()
    const selected = g.selected.has(r.id)
    c.globalAlpha = selected ? 1 : draft ? 0.7 : 0.48
    c.font = 'bold ' + 11 * scale + 'px sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    const segment = (q: Point, color: string, label: string) => {
      c.setLineDash([7 * scale, 5 * scale])
      c.lineDashOffset = -((now * 1.25) % 12) * scale
      c.beginPath()
      c.moveTo(p.x, p.y)
      c.lineTo(q.x, q.y)
      c.lineWidth = (selected ? 5 : 3.4) * scale
      c.strokeStyle = '#081520cd'
      c.stroke()
      c.lineWidth = (selected ? 2.7 : 1.7) * scale
      c.strokeStyle = color
      c.stroke()
      c.setLineDash([])
      c.beginPath()
      c.arc(q.x, q.y, (label.length > 2 ? 12 : 9) * scale, 0, Math.PI * 2)
      c.fillStyle = '#07141efe'
      c.fill()
      c.stroke()
      c.fillStyle = color
      c.fillText(label, q.x, q.y + scale * 0.5)
      p = q
    }
    for (const [i, step] of steps.entries()) {
      const { target, x, y, fromX, fromY } = step.args
      const hit = target && g.row(target)
      if (target && !hit) continue
      const color =
        step.type === 'order:attack' || step.type === 'order:bombard'
          ? '#ff9d7d'
          : step.type === 'order:move' || step.type === 'order:advance'
            ? '#98ffbd'
            : '#ffdb72'
      if (fromX !== undefined) segment(land.iso({ x: fromX, y: fromY! }), color, '◇')
      const q = hit
        ? anchor(g, land, hit)
        : x !== undefined
          ? land.iso({ x, y: y! })
          : { x: p.x, y: p.y - 23 * scale }
      segment(q, color, String(i + 1))
    }
    c.restore()
  }
  for (const [id, draft] of drafts.orders) {
    const row = g.row(id)
    if (row?.own) route(row, draft.steps, true)
  }
  for (const id of g.selected) {
    const r = g.row(id),
      plan = r?.own?.status?.plan
    if (r && plan && !drafts.orders.has(id)) route(r, plan, false)
  }
}
