import { check } from '@ra2remake/engine/packages/contracts/data.js'
export interface Pixels {
  width: number
  height: number
  x: number
  y: number
  data: Uint8Array
  light?: Uint8Array
}
export function palette(bytes: Uint8Array) {
  check(bytes.length >= 768, 'SHORT_PALETTE')
  const colors: number[] = []
  for (let i = 0; i < 768; i += 3)
    colors.push((bytes[i]! << 18) | (bytes[i + 1]! << 10) | (bytes[i + 2]! << 2))
  return colors
}
export function shp(bytes: Buffer) {
  check(bytes.length >= 8 && !bytes.readUInt16LE(0), 'BAD_SHP')
  const width = bytes.readUInt16LE(2),
    height = bytes.readUInt16LE(4),
    length = bytes.readUInt16LE(6)
  check(8 + length * 24 <= bytes.length && width <= 4096 && height <= 4096, 'BAD_SHP_SIZE')
  function frame(index: number): Pixels | undefined {
    if (index < 0 || index >= length) return
    const start = 8 + index * 24
    const x = bytes.readInt16LE(start) - Math.floor(width / 2),
      y = bytes.readInt16LE(start + 2) - Math.floor(height / 2)
    const w = bytes.readUInt16LE(start + 4),
      h = bytes.readUInt16LE(start + 6)
    const compression = bytes[start + 8]!
    let offset = bytes.readUInt32LE(start + 20)
    if (!offset || !w || !h) return
    check(w * h <= 4 * 1024 * 1024 && offset < bytes.length, 'BAD_FRAME_SIZE')
    const data = new Uint8Array(w * h)
    if (compression < 2) {
      check(offset + w * h <= bytes.length, 'TRUNCATED_IMAGE')
      data.set(bytes.subarray(offset, offset + w * h))
    } else {
      check(compression === 2 || compression === 3, 'UNKNOWN_COMPRESSION')
      for (let row = 0; row < h; row++) {
        const end = offset + bytes.readUInt16LE(offset)
        offset += 2
        check(end >= offset && end <= bytes.length, 'BAD_RLE_LENGTH')
        let col = 0
        while (offset < end) {
          const c = bytes[offset++]!
          if (!c && compression === 3) {
            check(offset < end, 'MISSING_SKIP')
            col += bytes[offset++]!
          } else {
            check(col < w, 'ROW_OVERFLOW')
            data[row * w + col++] = c
          }
        }
      }
    }
    return { width: w, height: h, x, y, data }
  }
  return { width, height, length, frame }
}
export function tmp(data: Buffer, index: number): (Pixels & { radar: number }) | undefined {
  const count = data.readUInt32LE(0) * data.readUInt32LE(4)
  if (index >= count || index < 0) return
  const off = data.readUInt32LE(16 + index * 4)
  if (!off) return
  const flags = data.readUInt32LE(off + 36)
  const extra = !!(flags & 1)
  const ex = extra ? data.readInt32LE(off + 20) - data.readInt32LE(off) : 0
  const ey = extra ? data.readInt32LE(off + 24) - data.readInt32LE(off + 4) : 0
  const ew = extra ? Math.abs(data.readInt32LE(off + 28)) : 0
  const eh = extra ? Math.abs(data.readInt32LE(off + 32)) : 0
  const left = Math.min(0, ex),
    top = Math.min(0, ey),
    width = Math.max(60, ex + ew) - left,
    height = Math.max(30, ey + eh) - top
  check(width <= 1024 && height <= 1024 && off + 952 <= data.length, 'BAD_TMP_FRAME')
  const pixels = new Uint8Array(width * height)
  let p = off + 52
  for (let y = 0; y < 29; y++) {
    const n = 60 - Math.abs(14 - y) * 4
    pixels.set(data.subarray(p, p + n), (y - top) * width + (60 - n) / 2 - left)
    p += n
  }
  if (flags & 2) p += 900
  if (extra) {
    check(p + ew * eh <= data.length, 'TRUNCATED_TMP')
    for (let row = 0; row < eh; row++)
      for (let col = 0; col < ew; col++) {
        const value = data[p++]!
        if (value) pixels[(row + ey - top) * width + col + ex - left] = value
      }
  }
  // TMP stores unsigned left and right radar RGB samples directly before the padding.
  // One averaged sample per subtile avoids visible seams at fractional radar scales.
  const leftRgb = data.readUIntBE(off + 43, 3),
    rightRgb = data.readUIntBE(off + 46, 3)
  const radar = (leftRgb & rightRgb) + (((leftRgb ^ rightRgb) & 0xfefefe) >> 1)
  return { width, height, x: left - 30, y: top - 15, data: pixels, radar }
}
