import { coefficients, terrainColor, terrainStyle } from './environment.js'
import type { Client } from './client.js'
import type { Point } from '@ra2remake/engine/modules/tactics/api.js'
import { mapBounds, Terrain, type Tile } from '@ra2remake/view/apps/render/terrain.js'
import { Relief } from '@ra2remake/view/apps/render/relief.js'

import { project, screen, world, pickCell } from '@ra2remake/view/apps/render/isometric.js'
import { FogTerrain } from '@ra2remake/view/apps/render/fog.js'
import { Shroud } from './shroud.js'
import { Scenery } from '@ra2remake/view/apps/render/viewport.js'
import { Radar } from './radar.js'
export { project }
export const distance = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2
// Input and its preview share a CSS pixel threshold at every zoom level.
export const boxDrag = (a: Point, b: Point) => distance(a, b) >= 9 ** 2
export function diamond(c: CanvasPath, p: Point, width = 1, height = 1) {
  const { x, y } = p
  c.moveTo(x, y - 15)
  c.lineTo(x + width * 30, y + width * 15 - 15)
  c.lineTo(x + (width - height) * 30, y + (width + height) * 15 - 15)
  c.lineTo(x - height * 30, y + height * 15 - 15)
  c.closePath()
}
const SIZE = 768
const MARGIN = 192
const address = (x: number, y: number) => x + ':' + y
export class Land {
  center: Point
  zoom = 1
  width = 0
  height = 0
  private readonly chunks = new Map<string, HTMLCanvasElement>()
  private slowFrames = 0
  private backdrop?:
    | {
        image: HTMLCanvasElement
        zoom: number
        zoomY: number
        x: number
        y: number
      }
    | undefined
  private readonly cells = new Map<string, Tile[]>()
  private readonly shroud: Shroud
  private readonly scanner: Radar
  private readonly minimap = document.createElement('canvas')
  readonly terrain: Terrain
  private readonly relief: Relief
  readonly attached: { key: string; pos: Point; at: Point }[] = []
  get decor() {
    return this.terrain.decor
  }
  private readonly decorBins: Scenery<(typeof this.decor)[number]>
  private readonly terrainBins: Scenery<(typeof this.attached)[number]>
  get visibleDecor() {
    return this.decorBins.nearby(this)
  }
  get visibleAttached() {
    return this.terrainBins.nearby(this)
  }
  private fieldBins?: {
    sight: Client['sight']
    revision: number
    index: Scenery<{ key: number; pos: Point }>
  }
  get visibleOre() {
    const sight = this.game.sight
    let bins = this.fieldBins
    if (!bins || bins.sight !== sight || bins.revision !== sight.oreRevision) {
      const cells = Array.from(sight.ore, ([key, field]) => ({ key, pos: this.iso(field) }))
      this.fieldBins = bins = {
        sight,
        revision: sight.oreRevision,
        index: new Scenery(cells, (cell) => cell.pos),
      }
    }
    return bins.index.nearby(this, 60)
  }
  readonly rect: { left: number; top: number; width: number; height: number }
  get levelTable() {
    return this.terrain.levels
  }
  constructor(
    private readonly game: Client,
    readonly canvas: HTMLCanvasElement,
    readonly radar: HTMLCanvasElement,
  ) {
    const { surface } = game.data.landscape
    this.rect = mapBounds(game.data.landscape)
    this.center = project(game.home.x, game.home.y, 0)
    const mini = this.minimap
    mini.width = radar.width
    mini.height = radar.height
    const ctx = mini.getContext('2d')!,
      rect = this.rect
    ctx.fillStyle = '#0c151b'
    ctx.fillRect(0, 0, mini.width, mini.height)
    const { scale, dx, dy } = this.radarTransform()
    ctx.setTransform(scale, 0, 0, scale * 2, dx, dy)
    ctx.beginPath()
    ctx.rect(rect.left, rect.top, rect.width, rect.height)
    ctx.clip()
    const { theater, lighting } = game.data.landscape
    const colors = new Map<number, string>()
    const light = coefficients(lighting)
    this.terrain = new Terrain(game.rules.map, game.data.landscape, (tile) => {
      const { x, y } = tile.at,
        p = tile
      const layer = 'attachment:' + tile.key
      if (game.ground.exists(layer)) this.attached.push({ key: layer, pos: p, at: tile.at })
      for (let iy = Math.floor((p.y - 256) / SIZE); iy <= Math.floor((p.y + 200) / SIZE); iy++)
        for (let ix = Math.floor((p.x - 128) / SIZE); ix <= Math.floor((p.x + 128) / SIZE); ix++) {
          const key = address(ix, iy),
            list = this.cells.get(key) ?? []
          list.push(tile)
          this.cells.set(key, list)
        }
      const terrain = game.rules.map.tiles[y]?.[x] ?? 'b'
      const rgb = game.ground.radarColor(tile.key, tile.variant) ?? terrainColor(theater, terrain)
      let color = colors.get(rgb)
      if (!color) {
        color = terrainStyle(rgb, light, true)
        colors.set(rgb, color)
      }
      ctx.fillStyle = color
      ctx.fillRect(p.x - 18, p.y - 16, 37, 33)
    })
    this.relief = new Relief(game.rules.map, this.terrain, game.ground)
    this.shroud = new Shroud(
      new FogTerrain(game.rules.map.width, game.rules.map.height, surface, (k) => this.cellHeight(k)),
      game.ground,
    )
    this.scanner = new Radar(game, this.radar, this.minimap, this.radarTransform(), (p) => this.iso(p))
    this.decorBins = new Scenery(this.decor, (item) => item.pos)
    this.terrainBins = new Scenery(this.attached, (item) => item.pos)
    this.resize()
    this.focus(game.home)
  }
  resize() {
    this.width = this.canvas.clientWidth
    this.height = this.canvas.clientHeight
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const width = Math.floor(this.width * dpr),
      height = Math.floor(this.height * dpr)
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
    }
    this.bound()
  }
  level(p: Point) {
    return this.terrain.level(p, this.game.broken)
  }
  cover(p: Point, width = 1, height = 1, lift = 0) {
    return this.relief.at(p, this.game.broken, width, height, lift)
  }
  private cellHeight(k: number) {
    return this.terrain.height(k, this.game.broken)
  }
  iso(p: Point) {
    return project(p.x, p.y, this.level(p))
  }
  screen(p: Point) {
    return screen(this, p)
  }
  world(p: Point) {
    return world(this, p)
  }
  pick(p: Point) {
    return pickCell(this.world(p), this.terrain.highest, (cell) => this.level(cell))
  }
  scale(p: Point, amount: number) {
    const before = this.world(p)
    this.zoom = Math.min(2.5, Math.max(0.5, this.zoom + amount))
    const after = this.world(p)
    this.pan(before.x - after.x, before.y - after.y)
  }
  focus(p: Point) {
    this.center = this.iso(p)
    this.bound()
  }
  pan(dx: number, dy: number) {
    this.center.x += dx
    this.center.y += dy
    this.bound()
  }
  bound() {
    const bound = (value: number, left: number, size: number, view: number) => {
      const pad = Math.min(size / 2, view / this.zoom / 2)
      return Math.max(left + pad, Math.min(left + size - pad, value))
    }
    const r = this.rect
    this.center.x = bound(this.center.x, r.left, r.width, this.width)
    this.center.y = bound(this.center.y, r.top, r.height, this.height)
  }
  inView(p: Point, pad = 200) {
    return (
      Math.abs(p.x - this.center.x) <= this.width / (2 * this.zoom) + pad &&
      Math.abs(p.y - this.center.y) <= this.height / (2 * this.zoom) + pad
    )
  }
  private chunk(x: number, y: number) {
    const key = address(x, y),
      ready = this.chunks.get(key)
    if (ready) {
      this.chunks.delete(key)
      this.chunks.set(key, ready)
      return ready
    }
    const item = document.createElement('canvas')
    // The Web canvas antialiases chunk edges at fractional device
    // scales. Repaint two world pixels of the next chunk at the same
    // coordinates so a semitransparent edge always has terrain below it.
    item.width = SIZE + 2
    item.height = SIZE + 2
    const ctx = item.getContext('2d')!
    ctx.translate(-x * SIZE, -y * SIZE)
    for (const t of this.cells.get(key) ?? []) {
      if (!this.game.ground.draw(ctx, t.key, t.x, t.y, 0, t.variant, t.elevation)) {
        const { theater, lighting } = this.game.data.landscape
        const type = this.game.rules.map.tiles[t.at.y]?.[t.at.x] ?? 'b'
        ctx.fillStyle = terrainStyle(
          terrainColor(theater, type),
          coefficients(lighting, t.elevation),
          false,
        )
        ctx.beginPath()
        diamond(ctx, t)
        ctx.fill()
      }
    }
    this.chunks.set(key, item)
    return item
  }
  begin(ctx: CanvasRenderingContext2D) {
    const scale = this.canvas.width / Math.max(1, this.width)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const left = this.center.x - this.width / (2 * this.zoom),
      top = this.center.y - this.height / (2 * this.zoom)
    const zoom = scale * this.zoom,
      zoomY = (this.canvas.height / Math.max(1, this.height)) * this.zoom
    const x = left * zoom,
      y = top * zoomY
    const { width, height } = this.canvas
    const w = width + MARGIN * 2,
      h = height + MARGIN * 2
    let cache = this.backdrop
    if (
      cache &&
      (cache.zoom !== zoom ||
        cache.zoomY !== zoomY ||
        cache.image.width !== w ||
        cache.image.height !== h)
    ) {
      cache = this.backdrop = undefined
      this.slowFrames = 0
    }
    // On a software canvas, re-sampling all visible terrain can cost
    // more than the sprites. Reuse an opaque, screen-resolution patch only
    // after several slow draws, never on the strength of a cold chunk load.
    if (this.slowFrames >= 6 && width && height && w * h <= 4 * 1024 * 1024) {
      let dx = cache ? Math.round(x - cache.x) : -1,
        dy = cache ? Math.round(y - cache.y) : -1
      if (!cache || dx < 0 || dy < 0 || dx + width > w || dy + height > h) {
        const image = cache?.image ?? document.createElement('canvas')
        if (!cache) {
          image.width = w
          image.height = h
        }
        cache = this.backdrop = { image, zoom, zoomY, x: x - MARGIN, y: y - MARGIN }
        const surface = image.getContext('2d', { alpha: false })!
        surface.setTransform(1, 0, 0, 1, 0, 0)
        this.paintTerrain(surface, zoom, zoomY, cache.x, cache.y)
        dx = dy = MARGIN
      }
      ctx.drawImage(cache.image, dx, dy, width, height, 0, 0, width, height)
      // Only the static background snaps to the device pixel grid. Keep
      // moving units, effects, map picking and fog in world coordinates.
      ctx.fillStyle = '#0b1114'
      ctx.setTransform(zoom, 0, 0, zoomY, -x, -y)
      ctx.imageSmoothingEnabled = this.zoom < 1.15
    } else {
      const before = performance.now(),
        previous = this.chunks.size
      this.paintTerrain(ctx, zoom, zoomY, x, y)
      if (previous === this.chunks.size && performance.now() - before >= 2.5) this.slowFrames++
      else this.slowFrames = 0
    }
  }
  private paintTerrain(
    ctx: CanvasRenderingContext2D,
    zoom: number,
    zoomY: number,
    dx: number,
    dy: number,
  ) {
    ctx.fillStyle = '#0b1114'
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    ctx.setTransform(zoom, 0, 0, zoomY, -dx, -dy)
    ctx.imageSmoothingEnabled = this.zoom < 1.15
    const previous = this.chunks.size
    let visible = 0
    for (
      let y = Math.floor(dy / zoomY / SIZE);
      y <= Math.floor((dy + ctx.canvas.height) / zoomY / SIZE);
      y++
    )
      for (
        let x = Math.floor(dx / zoom / SIZE);
        x <= Math.floor((dx + ctx.canvas.width) / zoom / SIZE);
        x++
      ) {
        visible++
        ctx.drawImage(this.chunk(x, y), x * SIZE, y * SIZE)
      }
    // A very wide display at minimum zoom may cover more than 36
    // chunks. Never evict one of the chunks we just painted.
    const limit = Math.max(36, visible + 4)
    if (this.chunks.size > limit || previous > limit)
      while (this.chunks.size > limit) this.chunks.delete(this.chunks.keys().next().value!)
  }
  fog(ctx: CanvasRenderingContext2D) {
    if (!this.game.shroud || (this.game.budget.satellite && !this.game.budget.blind.length)) return
    this.shroud.draw(ctx, this, this.game.sight)
  }
  private radarTransform() {
    const r = this.rect,
      scale = Math.min(this.radar.width / r.width, this.radar.height / (2 * r.height))
    return {
      scale,
      dx: (this.radar.width - r.width * scale) / 2 - r.left * scale,
      dy: (this.radar.height - r.height * scale * 2) / 2 - r.top * scale * 2,
    }
  }
  private radarWorld(p: Point) {
    const { scale, dx, dy } = this.radarTransform()
    return {
      x: ((p.x * this.radar.width) / this.radar.clientWidth - dx) / scale,
      y: ((p.y * this.radar.height) / this.radar.clientHeight - dy) / (2 * scale),
    }
  }
  radarTarget(p: Point) {
    const world = this.radarWorld(p)
    return { p: this.screen(world), hit: this.scanner.contact(world) }
  }
  radarFocus(p: Point) {
    this.center = this.radarWorld(p)
    this.bound()
  }
  drawRadar() {
    this.scanner.draw(this)
  }
}
