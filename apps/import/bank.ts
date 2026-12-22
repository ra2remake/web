import type { TextureIndex } from '@ra2remake/view/apps/bridge.js'
import type { Pixels } from './sprites.js'
import { palette } from './sprites.js'
import type { Media } from './library.js'
import { shp } from './sprites.js'
import { check } from '@ra2remake/engine/packages/contracts/data.js'
import { rasterize, banked, pitched, voxels, normalTables, lightTable, rasterBuffers } from './voxels.js'
// Indexed SHP layers (especially shadows) contain large transparent runs.
// Keep random access to each sprite without expanding the whole sheet in the browser.
export function sparsePixels(raw: Uint8Array) {
  if (raw.length < 256) return raw
  const out = new Uint8Array(raw.length)
  let p = 0
  for (let i = 0; i < raw.length; ) {
    const value = raw[i++]!
    if (p >= out.length - 1) return raw
    out[p++] = value
    if (!value) {
      const start = i - 1
      while (!raw[i] && i < raw.length && i - start < 255) i++
      out[p++] = i - start
    }
  }
  return p * 10 < raw.length * 9 ? out.slice(0, p) : raw
}
export class Bank {
  readonly index: TextureIndex = { animations: {}, colors: {}, frames: {}, sequences: {}, warnings: [] }
  readonly extension: string
  private readonly theaterLetter: string
  private offset = 0
  private raster?: ReturnType<typeof rasterBuffers>
  private normals?: ReturnType<typeof normalTables>
  private vpl: Uint8Array | undefined
  private chunks: Uint8Array[] = []
  private readonly sheets = new Map<string, ReturnType<typeof shp>>()
  private readonly aliases = new Map<string, string>()
  constructor(
    readonly source: Media,
    theater: string,
  ) {
    const t = source.atlas[theater]!
    this.extension = t.ext
    this.theaterLetter = t.letter
    const paletteFile = (
      {
        tem: 'temperat',
        sno: 'snow',
        des: 'desert',
        urb: 'urban',
        ubn: 'urbann',
        lun: 'lunar',
      } as Record<string, string>
    )[t.ext]!
    const colors = (name: string, alt?: string) => {
      const data = source.bytes(name) ?? (alt ? source.bytes(alt) : undefined)
      if (data && data.length >= 768) return palette(data)
      this.warn(name, 'missing palette')
      return Array.from({ length: 256 }, (_, i) => i * 0x010101)
    }
    this.index.colors.overlay = colors(paletteFile + '.pal')
    for (const key of ['iso', 'unit', 'anim', 'cameo', 'lib']) {
      const name = key === 'anim' || key === 'cameo' ? key : key + t.ext
      this.index.colors[key] = colors(name + '.pal', key + 'tem.pal')
    }
  }
  add(key: string, p: Pixels | undefined, pal = 'unit') {
    if (!p || this.index.frames[key]) return
    const stored = p.light ? p.data : sparsePixels(p.data)
    check(this.offset + stored.length + (p.light?.length ?? 0) < 192 * 1024 * 1024, 'ATLAS_BUDGET')
    this.index.frames[key] = [p.width, p.height, p.x, p.y, this.offset, pal, p.light ? 1 : 0]
    if (stored !== p.data) {
      this.index.frames[key]![7] = 255
      this.index.frames[key]![8] = stored.length
    }
    this.chunks.push(stored)
    this.offset += stored.length
    if (p.light) {
      this.chunks.push(p.light)
      this.offset += p.light.length
    }
  }
  alias(key: string, source: string) {
    const item = this.index.frames[source]
    if (item) this.index.frames[key] = item
  }
  find(name: string, theater = true, overlay = false, theaterOnly = false) {
    if (!name || !/^[a-z0-9_.-]+$/.test(name)) return
    const prefix = name.charAt(0),
      rest = name.slice(2)
    const list = overlay ? [name + '.' + this.extension] : []
    if (theater && name.length > 2)
      for (const letter of [this.theaterLetter, 'g']) list.push(prefix + letter + rest + '.shp')
    if (!theaterOnly) list.push(name + '.shp')
    return list.find((file) => this.source.files.has(file))
  }
  get(file?: string) {
    if (!file) return
    let sheet = this.sheets.get(file)
    if (!sheet) {
      const data = this.source.bytes(file)
      if (data) {
        sheet = shp(data)
        this.sheets.set(file, sheet)
      }
    }
    return sheet
  }
  part(key: string, file: string | undefined, index = 0, pal = 'unit', x = 0, y = 0) {
    if (!file) return
    const identity = [file, index, pal, x, y].join(':')
    const cached = this.aliases.get(identity)
    if (cached) {
      this.alias(key, cached)
      return
    }
    const data = this.get(file)?.frame(index)
    if (!data) return
    this.add(key, { ...data, x: data.x + x, y: data.y + y }, pal)
    this.aliases.set(identity, key)
  }
  sequence(
    key: string,
    file: string | undefined,
    frames: number[],
    pal = 'unit',
    x = 0,
    y = 0,
    preserveTiming = false,
  ) {
    const list: string[] = []
    for (const frame of frames) {
      const name = key + '#' + frame
      this.part(name, file, frame, pal, x, y)
      if (this.index.frames[name]) list.push(name)
      else if (preserveTiming) list.push('')
    }
    // An intentionally blank damaged strip (NACNST_AD) must still
    // override its intact counterpart, including the timing metadata.
    if (!list.some(Boolean) && !(preserveTiming && list.length && key.endsWith(':damaged'))) return
    // Some animations deliberately contain empty frames, e.g. the tail of
    // an explosion. Share one transparent pixel and preserve their timing.
    for (let i = 0; i < list.length; i++) {
      if (list[i]) continue
      const label = key + '#' + frames[i]
      this.add('blank', { width: 1, height: 1, x: 0, y: 0, data: new Uint8Array(1) }, 'unit')
      this.alias(label, 'blank')
      list[i] = label
    }
    this.index.sequences[key] = list
  }
  // One set of 32 directions per animated section group. Aliases for the
  // eight order directions also serve static previews and low-detail views.
  vehicle(
    key: string,
    names: string[],
    x = 0,
    y = 0,
    shadow = false,
    tiltSteps = 0,
    rollAngle = 0,
    shadowIndex?: number,
  ) {
    const files = names.flatMap((name) => {
      const vxl = this.source.bytes(name + '.vxl')
      if (!vxl) return []
      const hva = this.source.bytes(name + '.hva')
      const count = hva && hva.length >= 24 ? Math.min(32, Math.max(1, hva.readUInt32LE(16))) : 1
      return [{ vxl, hva, count }]
    })
    if (!files.length) return
    if (!this.raster) {
      this.raster = rasterBuffers()
      this.normals = normalTables(this.source)
      this.vpl = lightTable(this.source.bytes('voxels.vpl'))
    }
    const count = Math.max(...files.map((f) => f.count))
    for (let frame = 0; frame < count; frame++) {
      const model = files.flatMap((f) => voxels(f.vxl, f.hva, frame % f.count, this.normals))
      // ShadowIndex selects an HVA section, not an animation frame.
      // A propeller or rotor is normally separate from the fuselage.
      const part =
        shadow && !frame && shadowIndex !== undefined
          ? files.flatMap((f) => voxels(f.vxl, f.hva, 0, this.normals, shadowIndex))
          : undefined
      const silhouette = part?.length ? part : model
      if (!frame && rollAngle) {
        for (const sign of [-1, 1]) {
          const posed = banked(model, (sign * rollAngle * Math.PI) / 180)
          const shade =
            silhouette === model ? posed : banked(silhouette, (sign * rollAngle * Math.PI) / 180)
          for (let n = 0; n < 32; n++) {
            const label = key + ':bank' + sign + ':dir' + n
            this.add(label, rasterize(posed, n / 4, false, this.vpl, this.raster))
            if (shadow)
              this.add(label + ':shadow', rasterize(shade, n / 4, true, undefined, this.raster), 'shadow')
          }
        }
      }
      if (!frame && tiltSteps) {
        for (let pitch = -tiltSteps; pitch <= tiltSteps; pitch++) {
          const posed = pitched(model, (pitch * Math.PI) / (2 * tiltSteps))
          for (let n = 0; n < 32; n++)
            this.add(
              key + ':pitch' + pitch + ':dir' + n,
              rasterize(posed, n / 4, false, this.vpl, this.raster),
            )
        }
      }
      for (let n = 0; n < 32; n++) {
        const label = key + ':dir' + n
        const data = rasterize(model, n / 4, false, this.vpl, this.raster)
        if (!data) continue
        const id = label + '#' + frame
        this.add(id, { ...data, x: data.x + x, y: data.y + y })
        ;(this.index.sequences[label] ??= []).push(id)
        if (frame === 0) {
          if (n % 4 === 0) this.alias(key + ':' + n / 4, id)
          if (shadow)
            this.add(
              label + ':shadow',
              rasterize(silhouette, n / 4, true, undefined, this.raster),
              'shadow',
            )
        }
      }
    }
    return !!this.index.frames[key + ':0']
  }
  warn(key: string, message: unknown) {
    this.index.warnings.push(key + ' ' + String(message))
  }
  serialize() {
    const json = Buffer.from(JSON.stringify(this.index))
    const size = Buffer.alloc(4)
    size.writeUInt32LE(json.length)
    return Buffer.concat([size, json, ...this.chunks])
  }
}
