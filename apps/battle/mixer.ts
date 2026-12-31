import type { Point } from '@ra2remake/engine/modules/tactics/api.js'
import type { SoundGroup } from '@ra2remake/view/apps/bridge.js'
import type { Media } from './media.js'
import type { Land } from './land.js'
import type { Client } from './client.js'

type Bus = 'broadcast' | 'eva' | 'unit' | 'world' | 'ambient' | 'ui'
export interface Cue {
  bus?: Bus
  at?: Point
  priority?: number
  cooldown?: number
  delay?: number
}
export type SoundSink = (name: string, options?: Cue) => void
interface Speech {
  name: string
  priority: number
  expires: number
}
interface Playback {
  name: string
  bus: Bus
  space?: Spatial
  node?: AudioBufferSourceNode
  gain?: GainNode
  pan?: StereoPannerNode
}
interface Spatial {
  gain: number
  pan: number
}

// The visible rectangle, including its corners, is fully audible.
// Fade sources only beyond it. Web Audio uses equal-power panning.
export function viewportSound(p: Point, width: number, height: number): Spatial | undefined {
  const x = (p.x / Math.max(width, 1)) * 2 - 1,
    y = (p.y / Math.max(height, 1)) * 2 - 1
  const beyond = Math.max(0, (Math.abs(x) - 1) / 0.65, (Math.abs(y) - 1) / 0.8)
  if (beyond >= 1) return
  return { gain: 1 - beyond, pan: Math.max(-1, Math.min(1, x)) }
}

// The mixer clock and variant choices never enter orders, snapshots or RNG streams.
const clips = new Map<string, Promise<AudioBuffer>>()
let device: AudioContext | undefined
function output() {
  const context = (device ??= new AudioContext())
  if (context.state === 'suspended') void context.resume().catch(() => {})
  return context
}
// Call synchronously from the gesture that starts a match. Fetching the atlas
// first may exhaust the transient activation on a slow machine.
export function unlockAudio() {
  try {
    output()
  } catch {
    /* A browser without Web Audio can still play silently. */
  }
}
function buffer(ctx: BaseAudioContext, url: string) {
  let task = clips.get(url)
  if (task) clips.delete(url)
  else {
    task = fetch(url).then(async (r) => {
      if (!r.ok) throw Error('NO_AUDIO')
      return ctx.decodeAudioData(await r.arrayBuffer())
    })
    const request = task
    void task.catch(() => {
      if (clips.get(url) === request) clips.delete(url)
    })
  }
  clips.set(url, task)
  if (clips.size > 112) clips.delete(clips.keys().next().value!)
  return task
}
// A UI click must never cancel the music, gallery preview or a voice line.
export async function menuClick(media: Media, volume: number, disabled: boolean) {
  if (!volume || document.hidden) return
  try {
    const ctx = output(),
      src = ctx.createBufferSource(),
      gain = ctx.createGain()
    src.buffer = await buffer(ctx, media.url('audio', disabled ? 'menuscold' : 'menuclick'))
    gain.gain.value = volume / 320
    src.connect(gain).connect(ctx.destination)
    src.start()
  } catch {
    /* Audio packs are optional. */
  }
}
let sample: AudioBufferSourceNode | undefined
let previewId = 0
let previewGain: GainNode | undefined
let afterPreview: (() => void) | undefined
export function previewVolume(volume: number) {
  if (previewGain) previewGain.gain.value = volume / 320
}
export async function preview(media: Media, volume: number, id: string, done?: () => void) {
  stopPreview()
  if (!volume || document.hidden) return done?.()
  const ticket = previewId
  afterPreview = done
  try {
    const ctx = output(),
      sound = await buffer(ctx, media.url('audio', id))
    if (ticket !== previewId) return
    if (document.hidden) return stopPreview()
    const src = (sample = ctx.createBufferSource()),
      gain = ctx.createGain()
    src.buffer = sound
    previewGain = gain
    previewVolume(volume)
    src.onended = () => {
      if (ticket === previewId) {
        sample = undefined
        stopPreview()
      }
    }
    src.connect(gain).connect(ctx.destination)
    src.start()
  } catch {
    if (ticket === previewId) stopPreview()
  }
}
export function stopPreview() {
  ++previewId
  if (sample) {
    sample.onended = null
    sample.stop()
    sample = undefined
  }
  previewGain = undefined
  const done = afterPreview
  afterPreview = undefined
  done?.()
}

export function chooseSample(
  group: SoundGroup,
  previous?: string,
  part: 'attack' | 'main' | 'decay' = 'main',
) {
  const start = group.attack ?? 0,
    end = group.clips.length - (group.decay ?? 0)
  const from = part === 'attack' ? 0 : part === 'decay' ? end : start
  const to = part === 'attack' ? start : part === 'decay' ? group.clips.length : end
  if (to <= from) return
  let ix = from + Math.floor(Math.random() * (to - from))
  if (group.clips[ix] === previous && to - from > 1) ix = from + ((ix + 1 - from) % (to - from))
  return group.clips[ix]
}

// EVA is a single channel. Suppress repeats, expire stale lines and reserve
// priority for attacks, launches and the outcome even under heavy combat.
export class Announcements {
  readonly waiting: Speech[] = []
  private readonly until = new Map<string, number>()
  push(name: string, now: number, priority: number, cooldown: number) {
    for (let i = this.waiting.length - 1; i >= 0; i--)
      if (this.waiting[i]!.expires <= now) this.waiting.splice(i, 1)
    if (now < (this.until.get(name) ?? 0) || this.waiting.some((item) => item.name === name)) return
    this.until.set(name, now + cooldown)
    this.waiting.push({ name, priority, expires: now + 6000 })
    this.waiting.sort((a, b) => b.priority - a.priority)
  }
  shift(now: number) {
    while (this.waiting.length) {
      const next = this.waiting.shift()!
      if (next.expires > now) return next
    }
    return undefined
  }
  reset() {
    this.until.clear()
    this.waiting.length = 0
  }
}

const level: Record<Bus, number> = {
  broadcast: 0.52,
  eva: 0.62,
  unit: 0.58,
  world: 0.32,
  ambient: 0.18,
  ui: 0.29,
}
export interface AudioOutput {
  now?: () => number
  context: () => BaseAudioContext
  load: (context: BaseAudioContext, url: string) => Promise<AudioBuffer>
}
export class Mixer {
  private readonly active = new Set<Playback>()
  private readonly last = new Map<string, string>()
  private readonly until = new Map<string, number>()
  private readonly eva = new Announcements()
  private readonly looping = new Map<string, Playback>()
  private readonly scheduled: { name: string; at: Point; due: number }[] = []
  // Overview and seat one share a backing player but not an EVA queue.
  private focus: number
  constructor(
    private readonly game: Client,
    private readonly media: Media,
    private readonly land: Land,
    private readonly volume: () => number,
    private readonly audio: AudioOutput = { context: output, load: buffer },
  ) {
    this.focus = game.focus
  }
  private now() {
    return this.audio.now?.() ?? performance.now()
  }
  private get muted() {
    return this.game.quiet || !this.volume() || document.hidden || document.body.dataset.page !== 'battle'
  }
  private spatial(at?: Point): Spatial | undefined {
    if (!at) return { gain: 1, pan: 0 }
    const { width, height } = this.land
    const p = this.land.screen(this.land.iso(at))
    return viewportSound(p, width, height)
  }
  private remove(item: Playback) {
    this.active.delete(item)
    if (this.looping.get(item.name) === item) this.looping.delete(item.name)
  }
  private stop(item: Playback) {
    this.remove(item)
    if (item.node && item.gain) {
      item.node.onended = null
      const time = item.node.context.currentTime
      item.gain.gain.cancelScheduledValues(time)
      item.gain.gain.setTargetAtTime(0, time, 0.009)
      item.node.stop(time + 0.05)
    }
  }
  reset() {
    for (const item of this.active) this.stop(item)
    this.eva.reset()
    this.until.clear()
    this.scheduled.length = 0
    this.focus = this.game.focus
  }
  private async start(
    item: Playback,
    clip: string,
    space: Spatial,
    group?: SoundGroup,
    loop = false,
    follow?: () => void,
  ) {
    const started = this.now()
    const done = (complete = false) => {
      if (!this.active.has(item)) return
      this.remove(item)
      if (complete && follow) follow()
      if (item.bus === 'eva') this.announce()
    }
    this.active.add(item)
    try {
      const ctx = this.audio.context()
      const audio = await this.audio.load(ctx, this.media.url('audio', clip))
      if (!this.active.has(item)) return
      if (
        this.muted ||
        this.game.focus !== this.focus ||
        (!loop && item.bus === 'world' && this.now() - started > 550)
      ) {
        done()
        return
      }
      const src = (item.node = ctx.createBufferSource()),
        gain = (item.gain = ctx.createGain())
      src.buffer = audio
      src.loop = loop
      if (group?.pitch) {
        const [lo, hi] = group.pitch
        src.playbackRate.value = 1 + (lo + Math.random() * (hi - lo)) / 100
      }
      gain.gain.value =
        this.gain(item.bus, group, space) * (1 - (Math.random() * (group?.variation ?? 0)) / 100)
      if (item.bus === 'broadcast') {
        // Upmix mono announcements equally to both channels. They have
        // no world position, even if their producer is on screen.
        gain.channelCount = 2
        gain.channelCountMode = 'explicit'
      }
      src.connect(gain)
      if (ctx.createStereoPanner && (item.bus === 'world' || item.bus === 'ambient')) {
        const pan = (item.pan = ctx.createStereoPanner())
        pan.pan.value = space.pan
        gain.connect(pan).connect(ctx.destination)
      } else gain.connect(ctx.destination)
      src.onended = () => done(true)
      src.start()
    } catch {
      done()
    }
  }
  private gain(bus: Bus, group: SoundGroup | undefined, space: Spatial) {
    return (this.volume() / 100) * level[bus] * ((group?.volume ?? 100) / 100) * space.gain
  }
  private announce() {
    if (this.muted || this.focus !== this.game.focus) return
    for (const item of this.active) if (item.bus === 'eva') return
    const book = this.game.sprites.sounds?.eva[this.game.budget.faction]
    if (!book) return
    for (let line = this.eva.shift(this.now()); line; line = this.eva.shift(this.now())) {
      const clip = book[line.name]
      if (!clip) continue
      void this.start({ name: line.name, bus: 'eva' }, clip, { gain: 1, pan: 0 })
      return
    }
  }
  readonly play: SoundSink = (name, options = {}) => {
    if (!name || this.muted) return
    if (this.focus !== this.game.focus) this.reset()
    if (options.delay && options.at) {
      if (this.scheduled.length >= 64) this.scheduled.shift()
      this.scheduled.push({
        name,
        at: { x: options.at.x, y: options.at.y },
        due: this.game.time + options.delay,
      })
      return
    }
    const bus = options.bus ?? (name.startsWith('_amb_') ? 'ambient' : 'world')
    const now = this.now()
    if (bus === 'eva') {
      this.eva.push(name, now, options.priority ?? 1, options.cooldown ?? 1400)
      queueMicrotask(() => this.announce())
      return
    }
    const channel = bus === 'ambient' ? 'ambient' : bus + ':' + name
    if (now < (this.until.get(channel) ?? 0)) return
    const space = this.spatial(bus === 'broadcast' ? undefined : options.at)
    if (!space) return
    const group = this.game.sprites.sounds?.groups[name]
    if (
      !group &&
      !['select', 'fire', 'blast', 'rifle', 'order', 'power', 'unit', 'vehicle'].includes(name)
    )
      return
    const same: Playback[] = []
    for (const old of this.active) {
      if (bus === 'unit' && old.bus === 'unit') this.stop(old)
      else if (old.name === name && old.bus === bus) same.push(old)
    }
    if (same.length >= (group?.limit ?? 2)) {
      if (group?.interrupt) this.stop(same[0]!)
      else return
    }
    if (this.active.size >= 16 && bus !== 'unit' && bus !== 'broadcast' && bus !== 'ui') return
    const clip = group ? chooseSample(group, this.last.get(name)) : name
    if (!clip) return
    this.last.set(name, clip)
    this.until.set(
      channel,
      now + (options.cooldown ?? (bus === 'ambient' ? 4200 : bus === 'unit' ? 160 : 85)),
    )
    void this.start({ name, bus }, clip, space, group)
  }
  // At most one continuous instance per sample group. Follow the nearest
  // audible source and stop it when it leaves sight, even if no event fires.
  loops(sources: ReadonlyMap<string, Point>) {
    if (this.focus !== this.game.focus || this.muted) {
      this.reset()
      return
    }
    if (!this.game.paused) {
      let kept = 0
      for (const item of this.scheduled) {
        if (item.due > this.game.time) this.scheduled[kept++] = item
        else if (this.game.time - item.due <= 5) this.play(item.name, { at: item.at })
      }
      this.scheduled.length = kept
    }
    const groups = this.game.sprites.sounds?.groups
    if (!groups) return
    for (const [name, item] of this.looping) {
      const space = sources.has(name) ? this.spatial(sources.get(name)) : item.space
      if (!sources.has(name) || !space || this.game.paused || this.game.match.ended) {
        this.stop(item)
        const group = groups[name]!
        const tail = item.node && group.decay ? chooseSample(group, undefined, 'decay') : undefined
        if (tail && space && !this.game.paused && !this.game.match.ended)
          void this.start({ name, bus: 'world' }, tail, space, group)
      } else if (item.gain) {
        item.space = space
        const time = item.gain.context.currentTime
        item.gain.gain.setTargetAtTime(this.gain(item.bus, groups[name], space), time, 0.08)
        item.pan?.pan.setTargetAtTime(space.pan, time, 0.08)
      }
    }
    if (this.game.paused || this.game.match.ended) return
    for (const [name, point] of sources) {
      const group = groups[name],
        space = this.spatial(point)
      if (
        !space ||
        !group?.loop ||
        this.looping.has(name) ||
        this.looping.size >= 5 ||
        this.active.size >= 14
      )
        continue
      const main = chooseSample(group)
      if (!main) continue
      const item: Playback = { name, bus: name.startsWith('_amb_') ? 'ambient' : 'world', space }
      const loop = () => {
        this.looping.set(name, item)
        void this.start(item, main, item.space ?? space, group, true)
      }
      const intro = group.attack ? chooseSample(group, undefined, 'attack') : undefined
      if (!intro) loop()
      else {
        this.looping.set(name, item)
        void this.start(item, intro, space, group, false, loop)
      }
    }
  }
}
