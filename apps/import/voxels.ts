import { check } from '@ra2remake/engine/packages/contracts/data.js'
import type { Pixels } from './sprites.js'

import type { Media } from './library.js'

interface Voxel {
  x: number
  y: number
  z: number
  nx: number
  ny: number
  nz: number
  color: number
  unlit?: boolean
}
function matrix(
  hva: Buffer | undefined,
  section: number,
  count: number,
  multiplier: number,
  frame: number,
) {
  const values = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]
  if (hva && hva.length >= 24 + (64 + 48 * frame) * count && hva.readUInt32LE(20) === count) {
    for (let i = 0; i < 12; i++) {
      const v = hva.readFloatLE(24 + 16 * count + 48 * (section + frame * count) + 4 * i)
      if (Number.isFinite(v)) values[i] = i % 4 === 3 ? v * multiplier : v
    }
  }
  return (x: number, y: number, z: number, row: number) => {
    const j = row * 4
    return x * values[j]! + y * values[j + 1]! + z * values[j + 2]! + values[j + 3]!
  }
}

// VXL span offsets are relative to a section's data. Keep an empty
// two-voxel border for depth culling and surface-gradient sampling.
interface Volume {
  at: number
  index: number
  table: number
  cells: Uint8Array
  codes: Uint8Array
  sx: number
  sy: number
  sz: number
  stride: number
  level: number
}
function* sections(b: Buffer, limit = 8000000) {
  const count = b.readUInt32LE(20),
    start = 802 + 28 * count,
    end = start + b.readUInt32LE(28)
  check(
    count > 0 && count <= 256 && end + 92 * count <= b.length && count === b.readUInt32LE(24),
    'BAD_VXL_HEADER',
  )
  for (let index = 0; index < count; index++) {
    const at = end + 92 * index
    const columns = start + b.readUInt32LE(at),
      data = start + b.readUInt32LE(at + 8)
    const sx = b[at + 88]!,
      sy = b[at + 89]!,
      sz = b[at + 90]!
    limit -= sx * sy * sz
    check(
      limit >= 0 && sx * sy * sz <= 4000000 && columns + 8 * sx * sy <= end && data <= end,
      'BAD_VXL_VOLUME',
    )
    const stride = sx + 4,
      level = stride * (sy + 4)
    const cells = new Uint8Array(level * (sz + 4)),
      codes = new Uint8Array(cells.length)
    for (let y = 0; y < sy; y++)
      for (let x = 0; x < sx; x++) {
        const offset = b.readInt32LE(columns + 4 * (x + y * sx))
        if (offset < 0) continue
        let pos = data + offset,
          z = 0
        while (z < sz) {
          check(pos + 3 <= end, 'TRUNCATED_VXL')
          const skip = b[pos++]!,
            n = b[pos++]!
          z += skip
          check(skip + n > 0 && z + n <= sz && pos + 2 * n < end, 'BAD_VXL_SPAN')
          for (let j = 0; j < n; j++, z++) {
            const key = x + 2 + (y + 2) * stride + (z + 2) * level
            cells[key] = b[pos++]!
            codes[key] = b[pos++]!
          }
          pos++
        }
      }
    yield { cells, codes, at, index, table: b[at + 91]!, stride, level, sx, sy, sz }
  }
}

function surface(v: Volume, visit: (k: number, x: number, y: number, z: number) => void) {
  const { cells, sx, sy, sz, stride, level } = v
  for (let z = 0; z < sz; z++)
    for (let y = 0; y < sy; y++) {
      let k = 2 + (y + 2) * stride + (z + 2) * level
      for (let x = 0; x < sx; x++, k++) {
        if (
          cells[k] &&
          !(
            cells[k - 1] &&
            cells[k + 1] &&
            cells[k - stride] &&
            cells[k + stride] &&
            cells[k - level] &&
            cells[k + level]
          )
        )
          visit(k, x, y, z)
      }
    }
}

type NormalTables = Map<number, Float32Array>
type VoxelSource = Pick<Media, 'files' | 'bytes' | 'voxelNormals'>
const cache = new WeakMap<VoxelSource, NormalTables>()

// The format stores a direction index, not three signed components.
// Older installations omit the companion table. Never mix a partial
// or invalid copy with the geometry-based estimates below.
export function readNormals(data?: Buffer): NormalTables | undefined {
  if (data?.length !== 361 * 12) return
  const tables: NormalTables = new Map()
  let at = 0
  for (const count of [16, 36, 64, 245]) {
    const table = new Float32Array(count * 3)
    for (let i = 0; i < table.length; i += 3, at += 12) {
      const x = data.readFloatLE(at),
        y = data.readFloatLE(at + 4),
        z = data.readFloatLE(at + 8)
      if (!(Math.abs(Math.hypot(x, y, z) - 1) < 0.001)) return
      table[i] = x
      table[i + 1] = y
      table[i + 2] = z
    }
    tables.set(tables.size + 1, table)
  }
  return tables
}

// The normal table ID is per section. An authored normal can occur on a
// large hull, a single-pixel antenna and multiple turrets. Estimate it
// from all exposed surfaces in the same media stack, in model space.
function accumulate(v: Volume, table: Float32Array) {
  const { stride, level, cells, codes } = v
  const offsets: number[] = []
  for (let z = -2; z <= 2; z++)
    for (let y = -2; y <= 2; y++)
      for (let x = -2; x <= 2; x++) {
        const o = x + y * stride + z * level
        if (o > 0 && x * x + y * y + z * z <= 6) offsets.push(o, x, y, z)
      }
  surface(v, (k) => {
    let nx = 0,
      ny = 0,
      nz = 0
    for (let i = 0; i < offsets.length; i += 4) {
      const o = offsets[i]!
      const d = (cells[k - o] ? 1 : 0) - (cells[k + o] ? 1 : 0)
      nx += offsets[i + 1]! * d
      ny += offsets[i + 2]! * d
      nz += offsets[i + 3]! * d
    }
    const n = 3 * codes[k]!
    table[n] = table[n]! + nx
    table[n + 1] = table[n + 1]! + ny
    table[n + 2] = table[n + 2]! + nz
  })
}

export function normalTables(source: VoxelSource) {
  const existing = cache.get(source)
  if (existing) return existing
  const supplied = readNormals(source.voxelNormals)
  if (supplied) {
    cache.set(source, supplied)
    return supplied
  }
  const tables: NormalTables = new Map()
  let remaining = 24000000,
    bytes = 48000000,
    files = 512
  if (source.files.keys)
    for (const name of source.files.keys()) {
      if (!name.endsWith('.vxl')) continue
      if (--files < 0 || bytes < 0 || remaining < 0) break
      try {
        const data = source.bytes(name)
        if (!data) continue
        bytes -= data.length
        if (bytes < 0) break
        for (const v of sections(data, Math.min(remaining, 8000000))) {
          remaining -= v.sx * v.sy * v.sz
          let table = tables.get(v.table)
          if (!table) tables.set(v.table, (table = new Float32Array(3 * 256)))
          accumulate(v, table)
        }
      } catch {
        // Malformed optional art cannot block unrelated actors. The regular
        // actor import reports the offending filename when it is requested.
      }
    }
  for (const table of tables.values())
    for (let i = 0; i < table.length; i += 3) {
      const size = Math.hypot(table[i]!, table[i + 1]!, table[i + 2]!) || 1
      for (let j = i; j < i + 3; j++) table[j] = table[j]! / size
    }
  cache.set(source, tables)
  return tables
}

export function voxels(b: Buffer, hva?: Buffer, frame = 0, tables?: NormalTables, section?: number) {
  const model: Voxel[] = []
  for (const v of sections(b)) {
    const { at, index, table, sx, sy, sz, cells, codes, stride, level } = v
    if (section !== undefined && index !== section) continue
    const directions = tables?.get(table)
    const transform = matrix(hva, index, b.readUInt32LE(20), b.readFloatLE(at + 12), frame)
    const min = Array.from({ length: 3 }, (_, i) => b.readFloatLE(at + 64 + i * 4))
    const scale = [sx, sy, sz].map(
      (size, i) => (b.readFloatLE(at + 76 + i * 4) - min[i]!) / Math.max(1, size),
    )
    const filled = (k: number) => (cells[k] ? 1 : 0)
    surface(v, (k, x, y, z) => {
      const vx = min[0]! + scale[0]! * (x + 0.5),
        vy = min[1]! + scale[1]! * (y + 0.5),
        vz = min[2]! + scale[2]! * (z + 0.5)
      const n = codes[k]! * 3
      let a = directions?.[n] ?? 0,
        b = directions?.[n + 1] ?? 0,
        c = directions?.[n + 2] ?? 0
      if (!a && !b && !c) {
        a = filled(k - 1) - filled(k + 1)
        b = filled(k - stride) - filled(k + stride)
        c = filled(k - level) - filled(k + level)
        const size = Math.sqrt(a * a + b * b + c * c) || 1
        a /= size
        b /= size
        c /= size
      }
      model.push({
        x: transform(vx, vy, vz, 0),
        // HVA's lateral axis points to port. The game and roll
        // controls use a rightward-positive axis after transformation.
        y: -transform(vx, vy, vz, 1),
        z: transform(vx, vy, vz, 2),
        nx: transform(a, b, c, 0) - transform(0, 0, 0, 0),
        ny: transform(0, 0, 0, 1) - transform(a, b, c, 1),
        nz: transform(a, b, c, 2) - transform(0, 0, 0, 2),
        color: cells[k]!,
        unlit: codes[k]! >= 253,
      })
    })
  }
  return model
}

// Camera elevation is 30 degrees. Resolve depth across all sections, including
// the turret and barrel, before cropping to an image with a stable origin.
const size = 320,
  half = size / 2
export function rasterBuffers() {
  return {
    color: new Uint8Array(size * size),
    shade: new Uint8Array(size * size),
    zbuf: new Float32Array(size * size),
  }
}

// VOXELS.VPL stores 32 rows of 256 remapped indices after its header and
// palette. Row 8 is neutral. A missing table falls back to RGB shading.
export function lightTable(bytes?: Buffer) {
  if (!bytes || bytes.length < 784 + 32 * 256 || bytes.readUInt32LE(8) !== 32) return
  return bytes.subarray(784, 784 + 32 * 256)
}

// Rotate the original vertices and normals about the longitudinal
// axis. A positive turn lowers the starboard (positive Y) wing.
export function banked(model: Voxel[], angle: number) {
  const c = Math.cos(angle),
    s = Math.sin(angle)
  return model.map((v) => ({
    ...v,
    y: v.y * c + v.z * s,
    z: v.z * c - v.y * s,
    ny: v.ny * c + v.nz * s,
    nz: v.nz * c - v.ny * s,
  }))
}

// A missile's local X axis points from its tail toward the nose.
export function pitched(model: Voxel[], radians: number) {
  const c = Math.cos(radians),
    s = Math.sin(radians)
  return model.map((v) => ({
    ...v,
    x: v.x * c - v.z * s,
    z: v.x * s + v.z * c,
    nx: v.nx * c - v.nz * s,
    nz: v.nx * s + v.nz * c,
  }))
}

// The light is (-1/2, -sqrt(1/2), 1/2) in camera space. Rotate it
// back through the 60-degree view tilt. The half-vector uses the
// vertical reference direction, even when the camera is inclined.
const side = Math.SQRT1_2 / 2 + Math.sqrt(3) / 4
const up = 0.25 - Math.sqrt(3 / 8)
const halfLength = 1 / Math.sqrt(2 + 2 * up)
export function voxelLight(across: number, toward: number, z: number) {
  const diffuse = -0.5 * across + side * toward + up * z
  const h = Math.max(0, Math.min(1, (diffuse + z) * halfLength))
  const highlight = h / (3 - 2 * h)
  return Math.min(31, Math.floor(16 * (Math.max(0, diffuse) + highlight)))
}

export function rasterize(
  model: Voxel[],
  facing: number,
  shadow = false,
  vpl?: Uint8Array,
  work = rasterBuffers(),
): Pixels | undefined {
  const angle = ((facing - 2) * Math.PI) / 4,
    sin = Math.sin(angle),
    cos = Math.cos(angle)
  const { color, shade, zbuf } = work
  color.fill(0)
  if (!shadow) zbuf.fill(-Infinity)
  let minX = size,
    minY = size,
    maxX = 0,
    maxY = 0
  for (const v of model) {
    const wx = v.x * cos - v.y * sin,
      wy = v.x * sin + v.y * cos
    const sx = (wx - wy) * Math.SQRT1_2 + half + (shadow ? v.z * 0.42 : 0),
      sy = (wx + wy) * 0.35355339 - v.z * (shadow ? 0.12 : 0.8660254) + half
    const depth = (wx + wy) * 0.61237244 + v.z * 0.5
    const i = Math.floor(sx),
      j = Math.floor(sy)
    if (i < 0 || i >= size - 1 || j < 0 || j >= size - 1) continue
    if (shadow) {
      const at = i + size * j
      color[at] = color[at + 1] = color[at + size] = color[at + size + 1] = 1
      minX = Math.min(minX, i)
      minY = Math.min(minY, j)
      maxX = Math.max(maxX, i + 1)
      maxY = Math.max(maxY, j + 1)
      continue
    }
    const nx = v.nx * cos - v.ny * sin,
      ny = v.nx * sin + v.ny * cos
    const row = v.unlit ? 16 : voxelLight((nx - ny) * Math.SQRT1_2, (nx + ny) * Math.SQRT1_2, v.nz)
    const light = vpl ? 0 : Math.min(255, 96 + row * 12)
    const index = vpl ? vpl[(row << 8) + v.color]! : v.color
    for (let y = j; y <= j + 1; y++)
      for (let x = i; x <= i + 1; x++) {
        const bias = (sx - x) ** 2 + (sy - y) ** 2
        if (bias > 1.05) continue
        const k = x + y * size
        if (depth - bias < zbuf[k]!) continue
        zbuf[k] = depth - bias
        color[k] = index
        if (!vpl) shade[k] = light
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
      }
  }
  if (minX > maxX) return
  const width = maxX - minX + 1,
    height = maxY - minY + 1
  const data = new Uint8Array(width * height),
    light = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const at = (minY + y) * size + minX
    data.set(color.subarray(at, at + width), y * width)
    if (!vpl && !shadow) light.set(shade.subarray(at, at + width), y * width)
  }
  const pixels = { x: minX - half, y: minY - half, width, height, data }
  return shadow || vpl ? pixels : { ...pixels, light }
}
