import type { SpriteLayer } from './sprite-layer.js'
import { StampList } from '@ra2remake/view/apps/render/stamps.js'
import { overlaps, type Region } from '@ra2remake/view/apps/render/isometric.js'
// Small reusable marks remove thousands of tiny vector operations in
// large formations. They stay in world coordinates so camera transforms,
// visibility, overlap and selection order are unchanged.
type Stamp = HTMLCanvasElement
function stamp(
  width: number,
  height: number,
  scale: number,
  paint: (ctx: CanvasRenderingContext2D) => void,
) {
  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)
  paint(ctx)
  return canvas
}
export class Markers {
  layer: SpriteLayer | undefined
  private readonly list = new StampList<Stamp>()
  private backing: HTMLCanvasElement | undefined
  private transform: DOMMatrix | undefined
  private smooth = false
  private cached = false
  private staged = false
  private scale = 1
  private bounds: Region | undefined
  // Reuse a single overlay at display resolution. No downscaling and no
  // readback. Avoid a second surface for small formations or giant windows.
  beginOverlay(c: CanvasRenderingContext2D, actors: number) {
    this.staged = actors >= 900 && c.canvas.width * c.canvas.height <= 9 * 1024 * 1024
    if (!this.staged && (this.backing || this.list.size)) {
      this.list.finish()
      this.transform = undefined
      this.cached = false
      this.backing = undefined
    }
  }
  private mark(
    c: CanvasRenderingContext2D,
    image: Stamp,
    x: number,
    y: number,
    width: number,
    height: number,
  ) {
    if (this.bounds && !overlaps(this.bounds, x, y, width, height)) return
    if (this.staged) this.list.add(image, x, y, width, height)
    else c.drawImage(image, x, y, width, height)
  }
  endOverlay(c: CanvasRenderingContext2D) {
    if (!this.staged) return
    this.staged = false
    const changed = this.list.finish()
    if (!this.list.size) return
    const { width, height } = c.canvas
    const t = c.getTransform(),
      last = this.transform
    const moved =
      !last ||
      t.a !== last.a ||
      t.d !== last.d ||
      t.e !== last.e ||
      t.f !== last.f ||
      t.b !== last.b ||
      t.c !== last.c ||
      c.imageSmoothingEnabled !== this.smooth
    this.smooth = c.imageSmoothingEnabled
    this.transform = t
    // For mobile groups a few hundred direct blits are cheaper than
    // compositing a full extra surface. Only promote a stable group, or
    // split out a very large burst of draw commands.
    if (this.list.size < 400 || (this.list.size < 2200 && (changed || moved))) {
      this.cached = false
      this.list.paint((image, x, y, w, h) => c.drawImage(image, x, y, w, h))
      return
    }
    const dst = (this.backing ??= document.createElement('canvas'))
    const resized = dst.width !== width || dst.height !== height
    if (resized) {
      dst.width = width
      dst.height = height
    }
    if (!this.cached || changed || resized || moved) {
      const layer = dst.getContext('2d')!
      layer.resetTransform()
      layer.clearRect(0, 0, width, height)
      layer.setTransform(t)
      layer.imageSmoothingEnabled = this.smooth
      this.list.paint((image, x, y, w, h) => layer.drawImage(image, x, y, w, h))
      this.cached = true
    }
    c.save()
    c.resetTransform()
    c.drawImage(dst, 0, 0)
    c.restore()
  }
  private readonly bars = new Map<number, Stamp>()
  private readonly rings = new Map<string, Stamp>()
  private readonly medals = new Map<number, Stamp>()
  private readonly careIcons = new Map<string, Stamp>()
  private readonly shadows = new Map<number, Stamp>()
  begin(scale: number, bounds?: Region) {
    this.bounds = bounds
    const factor = Math.max(1, Math.min(4, Math.ceil(scale)))
    if (factor === this.scale) return
    this.scale = factor
    this.bars.clear()
    this.rings.clear()
    this.shadows.clear()
    this.medals.clear()
    this.careIcons.clear()
  }
  health(
    c: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    ratio: number,
    selected: boolean,
  ) {
    const border = selected ? 3 : 1
    // Whole segments only. The final segment always means full health.
    const filled = ratio === 1 ? w : 4 * Math.max(1, Math.floor(Math.ceil(w / 4) * ratio))
    const color = ratio > 0.5 ? 0 : ratio > 0.25 ? 1 : 2
    const width = w + 2 * border,
      height = h + 2 * border
    const key = (((w * 4096 + filled) * 16 + h) * 4 + color) * 2 + Number(selected)
    let image = this.bars.get(key)
    if (!image) {
      image = stamp(width, height, this.scale, (ctx) => {
        if (selected) {
          ctx.fillStyle = '#f4ffd6'
          ctx.fillRect(0, 0, width, height)
        }
        ctx.fillStyle = '#0b0c0d'
        ctx.fillRect(border - 1, border - 1, w + 2, h + 2)
        ctx.fillStyle = color === 0 ? '#67e557' : color === 1 ? '#ffdc48' : '#ff5341'
        for (let i = 0; i < filled; i += 4) ctx.fillRect(border + i, border, Math.min(3, w - i), h)
      })
      if (this.bars.size >= 256) this.bars.delete(this.bars.keys().next().value!)
      this.bars.set(key, image)
    }
    this.mark(c, image, x - border, y - border, width, height)
  }
  ring(c: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string) {
    const key = radius + color
    let image = this.rings.get(key)
    const width = 2 * radius + 4,
      height = radius + 4
    if (!image) {
      image = stamp(width, height, this.scale, (ctx) => {
        ctx.lineWidth = 1.6
        ctx.strokeStyle = color
        ctx.fillStyle = color + '12'
        ctx.beginPath()
        ctx.ellipse(width / 2, height / 2, radius, radius / 2, 0, 0, 2 * Math.PI)
        ctx.fill()
        ctx.stroke()
      })
      this.rings.set(key, image)
    }
    if (this.bounds && !overlaps(this.bounds, x - width / 2, y - height / 2, width, height))
      return this.layer?.culled()
    if (this.layer) this.layer.blit(image, x - width / 2, y - height / 2, width, height)
    else c.drawImage(image, x - width / 2, y - height / 2, width, height)
  }
  shadow(c: CanvasRenderingContext2D, x: number, y: number, size: number) {
    let image = this.shadows.get(size)
    const width = 2 * size + 2,
      height = 2 * Math.ceil(size * 0.46) + 2
    if (!image) {
      image = stamp(width, height, this.scale, (ctx) => {
        ctx.fillStyle = '#090b0d59'
        ctx.beginPath()
        ctx.ellipse(width / 2, height / 2, size, size * 0.46, 0, 0, Math.PI * 2)
        ctx.fill()
      })
      this.shadows.set(size, image)
    }
    if (this.bounds && !overlaps(this.bounds, x - width / 2, y - height / 2, width, height))
      return this.layer?.culled()
    if (this.layer) this.layer.blit(image, x - width / 2, y - height / 2, width, height)
    else c.drawImage(image, x - width / 2, y - height / 2, width, height)
  }

  rank(ctx: CanvasRenderingContext2D, x: number, y: number, rank: number, scale: number) {
    const id = rank === 2 ? 2 : 1
    let image = this.medals.get(id)
    if (!image) {
      image = stamp(24, 24, Math.max(2, this.scale), (c) => {
        c.translate(12, 12)
        c.lineJoin = 'round'
        c.lineWidth = 3.4
        c.strokeStyle = '#10121b'
        c.fillStyle = rank === 2 ? '#ffcb2c' : '#f7f7ec'
        const radius = rank === 2 ? 8.5 : 6.6
        c.beginPath()
        for (let i = 0; i < 10; i++) {
          const a = Math.PI * (i / 5 - 0.5),
            r = i % 2 ? radius * 0.46 : radius
          c.lineTo(r * Math.cos(a), r * Math.sin(a))
        }
        c.closePath()
        c.stroke()
        c.fill()
        if (rank === 2) {
          c.fillStyle = '#b82a12'
          c.beginPath()
          c.arc(0, 0, 2.3, 0, Math.PI * 2)
          c.fill()
        }
      })
      this.medals.set(id, image)
    }
    const r = 12 * scale
    this.mark(ctx, image, x - r, y - r, 2 * r, 2 * r)
  }
  care(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    kind: 'hospital' | 'workshop',
    flash: boolean,
  ) {
    const id = flash ? kind + '+' : kind
    let image = this.careIcons.get(id)
    if (!image) {
      image = stamp(18, 18, Math.max(2, this.scale), (c) => {
        c.translate(9, 9)
        if (flash) c.scale(1.3, 1.3)
        c.fillStyle = '#071216'
        c.fillRect(-6, -6, 12, 12)
        c.fillStyle = flash ? 'white' : kind === 'hospital' ? '#5bfd9e' : '#ffcc55'
        if (kind === 'hospital') {
          c.fillRect(-5, -1.5, 10, 3)
          c.fillRect(-1.5, -5, 3, 10)
        } else {
          c.rotate(0.7)
          c.fillRect(-1.5, -2, 3, 8)
          c.fillRect(-3, -4, 6, 4)
          c.fillStyle = '#071216'
          c.fillRect(-1, -4, 2, 2)
        }
      })
      this.careIcons.set(id, image)
    }
    this.mark(ctx, image, x - 9, y - 9, 18, 18)
  }
}
