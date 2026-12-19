import { blockSize, FogBlock, FogTerrain } from '@ra2remake/view/apps/render/fog.js'
import type { FogPainter, Visibility } from '@ra2remake/view/apps/render/fog.js'
import { viewBounds } from '@ra2remake/view/apps/render/isometric.js'
import type { Viewport } from '@ra2remake/view/apps/render/isometric.js'
import type { Textures } from './textures.js'

const shade = '#020507'
// A one-to-one stencil that tessellates exactly, including the shared
// centre scan line. Scaling is applied only after composing the mask.
function diamond() {
  const tile = document.createElement('canvas')
  tile.width = 60
  tile.height = 30
  const c = tile.getContext('2d')!
  c.fillStyle = shade
  for (let y = 1; y < 30; y++) {
    const half = 2 * Math.min(y, 30 - y)
    c.fillRect(30 - half, y, 2 * half, 1)
  }
  return tile
}

const bleed = 4
const span = blockSize + 2 * bleed
interface Patch {
  block: FogBlock
  surface?: HTMLCanvasElement | undefined
}
// Only mixed blocks need a raster. Fully covered and fully explored
// sections neither allocate a texture nor upload a screen-sized bitmap.
export class Shroud implements FogPainter {
  private readonly stencil = diamond()
  private readonly scratch = FogBlock.workspace()
  private readonly blocks = new Map<string, Patch>()
  private readonly spare: HTMLCanvasElement[] = []
  private ctx!: CanvasRenderingContext2D
  private erasing = false
  private left = 0
  private top = 0
  private right = 0
  private bottom = 0
  private sight: Visibility | undefined
  private revision = -1
  constructor(
    private readonly terrain: FogTerrain,
    private readonly ground: Textures,
  ) {}

  begin(level: number) {
    const c = this.ctx
    this.erasing = level === 0
    c.fillStyle = shade
    if (level !== 0) c.clearRect(-bleed, -bleed, span, span)
    if (level !== 2) {
      c.globalAlpha = level === 0 ? 1 : 61 / 125
      c.fillRect(-bleed, -bleed, span, span)
    }
    if (this.erasing) c.globalCompositeOperation = 'destination-out'
  }
  stamp(x: number, y: number, level: number) {
    this.ctx.globalAlpha = level === 1 ? (this.erasing ? 64 : 61) / 125 : 1
    this.ctx.drawImage(this.stencil, x - 30, y - 15)
  }
  edges() {
    this.ctx.globalCompositeOperation = 'source-over'
    this.ctx.globalAlpha = 1
  }
  edge(x: number, y: number, fog: number, shroud: number) {
    if (fog) this.ground.draw(this.ctx, 'fog:' + fog, x, y)
    if (shroud) this.ground.draw(this.ctx, 'shroud:' + shroud, x, y)
  }
  private release(p: Patch) {
    if (!p.surface) return
    if (this.spare.length < 8) this.spare.push(p.surface)
    p.surface = undefined
  }
  private repaint(p: Patch) {
    if (p.block.uniform >= 0) {
      this.release(p)
      return
    }
    if (!p.surface) {
      p.surface = this.spare.pop() ?? document.createElement('canvas')
      if (p.surface.width !== span || p.surface.height !== span) {
        p.surface.width = p.surface.height = span
      }
    }
    this.ctx = p.surface.getContext('2d')!
    this.ctx.setTransform(1, 0, 0, 1, bleed, bleed)
    p.block.paint(this)
  }
  private update(view: Viewport, sight: Visibility) {
    const bounds = viewBounds(view),
      s = blockSize
    const left = Math.floor(bounds.left / s) * s,
      top = Math.floor(bounds.top / s) * s
    const right = Math.ceil(bounds.right / s) * s,
      bottom = Math.ceil(bounds.bottom / s) * s
    const moved = left !== this.left || top !== this.top || right !== this.right || bottom !== this.bottom
    if (!moved && this.sight === sight && this.revision === sight.visibilityRevision) return
    if (moved) {
      for (const [key, p] of this.blocks) {
        const { x, y } = p.block
        if (x < left || y < top || x >= right || y >= bottom) {
          this.blocks.delete(key)
          this.release(p)
        }
      }
      this.left = left
      this.top = top
      this.right = right
      this.bottom = bottom
    }
    this.sight = sight
    this.revision = sight.visibilityRevision
    for (let y = top; y < bottom; y += s)
      for (let x = left; x < right; x += s) {
        const key = x + ':' + y
        let p = this.blocks.get(key)
        if (!p) this.blocks.set(key, (p = { block: new FogBlock(x, y) }))
        if (p.block.update(this.terrain, sight, this.scratch)) this.repaint(p)
      }
  }
  draw(target: CanvasRenderingContext2D, view: Viewport, sight: Visibility) {
    this.update(view, sight)
    // Snap only the shared clip edge. The source stays at the exact
    // projection even while zooming and on fractional pixel ratios.
    const { a, d, e, f } = target.getTransform()
    if (!a || !d) return
    target.save()
    target.setTransform(1, 0, 0, 1, 0, 0)
    target.imageSmoothingEnabled = true
    target.fillStyle = shade
    for (const { block, surface } of this.blocks.values()) {
      if (block.clear) continue
      const x = block.x * a + e,
        y = block.y * d + f
      const left = Math.round(x),
        top = Math.round(y)
      const w = Math.round((block.x + blockSize) * a + e) - left,
        h = Math.round((block.y + blockSize) * d + f) - top
      if (surface) {
        target.drawImage(
          surface,
          bleed + (left - x) / a,
          bleed + (top - y) / d,
          w / a,
          h / d,
          left,
          top,
          w,
          h,
        )
      } else {
        if (block.uniform === 1) target.globalAlpha = 61 / 125
        target.fillRect(left, top, w, h)
        if (block.uniform === 1) target.globalAlpha = 1
      }
    }
    target.restore()
  }
}
