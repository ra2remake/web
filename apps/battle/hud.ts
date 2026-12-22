import { lanes, type Info, type Lane } from '@ra2remake/engine/modules/tactics/api.js'

type Budget = NonNullable<Info['economy']>

// Restoring power may shorten the current stage before its next update.
function stageTime(ticks: number, elapsed = 0) {
  return Math.min(elapsed, ticks - 1)
}

// A logic tick can be part of a much longer payment interval (54 steps
// in stock production). Only the head of a lane owns a running timer.
export function stagedCost(budget: Budget, fraction: number) {
  let due = 0
  if (budget.nextProduction)
    for (const lane of lanes) {
      const step = budget.nextProduction[lane]
      if (!step) continue
      const job = budget.queues[lane][0]!
      const elapsed = stageTime(step.ticks, job.stageTicks) + (job.paused ? 0 : fraction)
      due += (step.paid - job.paid) * Math.min(1, elapsed / step.ticks)
    }
  return Math.min(budget.credits, due)
}

export function sweep(budget: Budget, lane: Lane, full: number) {
  const job = budget.queues[lane][0]!
  const step = budget.nextProduction?.[lane]
  const delta = step ? (step.work - job.work) / step.ticks : 0
  const elapsed = stageTime(step?.ticks ?? 1, job.stageTicks)
  const work = job.work + delta * elapsed
  return { base: work / full, rate: job.paused ? 0 : delta / full }
}

// Interpolate incidental expenses such as repairs between UI frames.
export class DisplayValue {
  private from: number
  private span = 0
  constructor(
    public target: number,
    private start: number,
  ) {
    this.from = target
  }
  at(now: number) {
    if (!this.span || now >= this.start + this.span) return this.target
    return this.from + ((this.target - this.from) * Math.max(0, now - this.start)) / this.span
  }
  set(value: number, now: number, snap = false) {
    if (snap) {
      this.span = 0
      this.from = this.target = value
    } else {
      if (value === this.target) return
      this.from = this.at(now)
      this.target = value
      this.span = value > this.from ? 320 : 90
    }
    this.start = now
  }
}

function paint(veil: HTMLElement, fraction: number) {
  veil.style.setProperty('--sweep', fraction * 100 + '%')
}

export class Sweeps {
  private readonly running = new Map<HTMLElement, { base: number; rate: number }>()
  private frame = -1

  clear() {
    this.running.clear()
  }
  sample(veil: HTMLElement, base: number, rate = 0) {
    if (base >= 1) {
      if (this.running.delete(veil)) veil.style.removeProperty('--sweep')
      return
    }
    if (!this.running.has(veil)) paint(veil, base)
    this.running.set(veil, { base, rate })
  }
  draw(now: number, fraction: number) {
    const frame = Math.floor((now * 30) / 1000)
    if (this.frame === frame) return
    this.frame = frame
    for (const [veil, value] of this.running) paint(veil, Math.min(1, value.base + value.rate * fraction))
  }
}
