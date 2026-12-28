import { infantryRate } from '@ra2remake/view/apps/render/animation.js'
import type { ActorStyle } from '@ra2remake/view/apps/bridge.js'
import type { Section } from './weapons.js'
import type { Ini } from './ww.js'
import { int, lower, names, yes } from './weapons.js'
import type { Bank } from './bank.js'
import { animate, range, strip, timed } from './animation.js'

export function turretArt(
  bank: Bank,
  key: string,
  name: string,
  rule: Section,
  data: Section,
  style: ActorStyle,
  structure: boolean,
) {
  const turret = structure ? lower(rule.turretanim) : name + 'tur'
  if (!turret || (structure && !yes(rule.turretanimisvoxel))) return
  if (!bank.vehicle(key + ':turret', [turret])) return
  const barrel = structure ? turret.replace(/tur$/, 'barl') : name + 'barl'
  if (barrel !== turret) bank.vehicle(key + ':barrel', [barrel])
  const variants: Record<string, number> = {}
  for (const [slot, value] of Object.entries(rule)) {
    if (!slot.endsWith('turretindex')) continue
    const variant = int(value)
    const mode = int(rule[slot.replace(/index$/, 'weapon')], -1)
    if (mode < 0 || !variant || variant > 32) continue
    const label = key + ':turret' + variant
    if (bank.index.frames[label + ':0'] || bank.vehicle(label, [turret + variant])) {
      variants[mode] = variant
      for (const id of [rule['weapon' + (mode + 1)], rule['eliteweapon' + (mode + 1)]])
        if (id) variants['gun:' + lower(id)] = variant
    }
  }
  const charge = yes(rule.ischargeturret) ? Math.min(32, int(rule.turretcount)) : 0
  let chargeFrames = 1
  while (chargeFrames < charge && bank.vehicle(key + ':turret' + chargeFrames, [turret + chargeFrames]))
    chargeFrames++
  style.turret = {
    ...(chargeFrames > 1 ? { chargeFrames } : {}),
    x: int(rule.turretanimx),
    y: int(rule.turretanimy),
    offset: int(data.turretoffset),
    barrel: int(rule.barreltravel, yes(data.recoilless) ? 0 : 3),
    frames: [
      int(rule.barrelcompressframes, 1),
      int(rule.barrelholdframes, 1),
      int(rule.barrelrecoverframes, 5),
    ],
    variants,
  }
}

export function vehicleArt(
  bank: Bank,
  key: string,
  name: string,
  rule: Section,
  data: Section,
  style: ActorStyle,
  art: Ini,
) {
  const fixedWing = /^\{4a582746/i.test(rule.locomotor ?? '')
  const bankAngle = fixedWing ? int(rule.rollangle, 30) : 0
  const shadowIndex = data.shadowindex === undefined ? undefined : int(data.shadowindex, -1)
  if (
    !bank.vehicle(
      key,
      [name],
      0,
      0,
      !yes(data.noshadow) || lower(rule.movementzone) === 'fly',
      0,
      bankAngle,
      shadowIndex,
    )
  ) {
    bank.warn(key, 'missing model ' + name)
    return
  }
  style.voxel = true
  style.spinning = yes(rule.turretspins)
  turretArt(bank, key, name, rule, data, style, false)
  if (rule.unloadingclass) {
    const alternate = lower(rule.unloadingclass)
    if (bank.vehicle(key + ':unload', [alternate], 0, 0, true))
      bank.vehicle(key + ':unload:turret', [alternate + 'tur'])
  }
  if (rule.deployinganim) {
    const id = lower(rule.deployinganim),
      cfg = art.get(id) ?? {}
    const file = bank.find(lower(cfg.image || id), false)
    const count = file ? (bank.get(file)?.length ?? 0) : 0
    const n = yes(cfg.shadow) ? Math.floor(count / 2) : count
    if (file && n) {
      const rate = int(cfg.rate, 0)
      const hold = rate > 0 ? Math.max(1, Math.floor(900 / rate)) : 0
      animate(
        bank,
        key + ':deploy',
        file,
        range(n),
        'unit',
        timed(hold ? 1 / hold : 0.6, n, 1),
        yes(cfg.shadow) ? n : 0,
      )
      if (cfg.startsound) style.sounds.deploysound ??= lower(cfg.startsound)
    }
  }
  if (rule.spawns) bank.vehicle(key + ':empty', [name + 'wo'], 0, 0, true)
}

export function mobileArt(
  bank: Bank,
  key: string,
  file: string,
  rule: Section,
  data: Section,
  style: ActorStyle,
  seq?: Section,
) {
  const total = bank.get(file)!.length
  style.naval = yes(rule.naval)
  const mobile = !!seq
  const stride = Math.min(64, Math.max(1, int(data.facings, 8)))
  const walk = int(data.walkframes),
    stand = int(data.standingframes, 1),
    fire = int(data.firingframes)
  const poses = seq ?? {
    ready: [int(data.startstandframe, walk * stride), stand, stand].join(','),
    walk: [int(data.startwalkframe), walk, walk].join(','),
    fireup: [int(data.startfiringframe, (walk + stand) * stride), fire, fire].join(','),
  }
  const shadow =
    !yes(data.noshadow) && total % 2 === 0 && (mobile || total >= 2 * (walk + stand + fire) * stride)
  const count = shadow ? total / 2 : total
  // Many infantry have a painted black foot shadow in the main image
  // and no populated second strip. Only these use colour 12 as alpha.
  if (
    mobile &&
    !(shadow && bank.get(file)?.frame(count)) &&
    (bank
      .get(file)
      ?.frame(0)
      ?.data.filter((x) => x === 12).length ?? 0) >= 8
  )
    style.embeddedShadow = true
  style.prone =
    mobile &&
    data.crawls !== 'no' &&
    !yes(rule.fearless) &&
    !yes(rule.fraidycat) &&
    !!poses.down &&
    !!poses.prone
  // DogSequence has six running frames for a roughly twelve-tick stride.
  const run = mobile && data.sequence?.toLowerCase() === 'dogsequence'
  style.walkRate = run ? 0.5 : mobile ? infantryRate('walk') : 1 / Math.max(1, int(rule.walkrate, 1))
  const idle = int(rule.idlerate, 0)
  style.idleRate = idle > 0 ? 1 / idle : 0
  for (const [pose, value] of Object.entries(poses)) {
    if (!/^[a-z][a-z0-9]*$/.test(pose) || pose.endsWith('sounds')) continue
    const [base, len, step] = names(value)
    const size = int(len),
      mult = int(step)
    if (size <= 0 || size > 512) continue
    // UnitClass uses a separate motion counter and a two-tick fire
    // strip (0x73C64B). Infantry have a timer per sequence.
    const rate = pose === 'walk' ? style.walkRate : mobile ? infantryRate(pose) : 0.5
    for (let n = 0; n < 8; n++) {
      // Direction 0 in the simulation points NE. SHP direction 0 points N,
      // with positive indices going counterclockwise.
      const dir = Math.round(((7 - n) * stride) / 8) % stride
      const start = int(base) + dir * mult
      if (start < 0 || start >= count) continue
      const frames = range(Math.min(size, count - start), start)
      animate(
        bank,
        key + ':' + pose + ':' + n,
        file,
        frames,
        'unit',
        { ...timed(rate, frames.length), ...(!mobile && pose === 'fireup' ? { reverse: true } : {}) },
        shadow ? count : 0,
      )
    }
  }
  if (!bank.index.sequences[key + ':ready:0']) {
    for (let n = 0; n < 8; n++) bank.sequence(key + ':ready:' + n, file, [0])
  }
}

const components: Record<string, string> = {
  idleanim: 'anim0',
  activeanim: 'anim1',
  activeanimtwo: 'anim2',
  activeanimthree: 'anim3',
  activeanimfour: 'anim4',
  productionanim: 'anim5',
  idleanimtwo: 'anim6',
  specialanim: 'special',
  specialanimtwo: 'special2',
  specialanimthree: 'special3',
  specialanimfour: 'special4',
  superanim: 'charge',
  superanimtwo: 'arming',
  superanimthree: 'ready',
  superanimfour: 'launch',
  underdooranim: 'apron',
  deployinganim: 'open',
  underroofdooranim: 'roof',
  roofdeployinganim: 'roofopen',
}
export function buildingArt(
  bank: Bank,
  key: string,
  art: Ini,
  rule: Section,
  data: Section,
  style: ActorStyle,
  file: string,
  bunker: boolean,
  buildTicks: number,
  preview = false,
  registered?: ReadonlySet<string>,
) {
  const palette = yes(data.terrainpalette) ? 'iso' : 'unit'
  const total = bank.get(file)!.length
  bank.part(key, file, 0, palette)
  const half = Math.floor(total / 2)
  if (yes(rule.wall) && total >= 32) {
    for (let i = 0; i < 16; i++) {
      bank.part(key + ':wall' + i, file, i, palette)
      bank.part(key + ':ruin' + i, file, i + 16, palette)
      if (half >= 32) bank.part(key + ':wall-shadow' + i, file, i + half, 'shadow')
    }
    return
  }
  if (total >= 4) bank.part(key + ':damaged', file, 1, palette)
  if (half && !yes(data.noshadow)) {
    bank.part(key + ':shadow', file, half, 'shadow')
    if (half >= 2) bank.part(key + ':damaged:shadow', file, half + 1, 'shadow')
  }
  // BuildingClass::GetImageFrame (0x43F02A). Occupied facades are
  // full replacement images with their own shadows. The fourth image
  // on a civilian sheet can be the rubble rather than a damaged post.
  // The rubble overlay always uses the theatre palette, including
  // on civilian sheets whose intact and damaged faces use UNIT.
  if (half >= 4 && yes(rule.leaverubble)) bank.part(key + ':rubble', file, 3, 'iso')
  if (yes(rule.canbeoccupied) && half >= 3) {
    const occupied = (suffix: string, n: number) => {
      bank.part(key + suffix, file, n, palette)
      if (!yes(data.noshadow)) bank.part(key + suffix + ':shadow', file, n + half, 'shadow')
    }
    occupied(':occupied', 2)
    if (half >= 4 && Number(rule.techlevel) > 0) occupied(':occupied:damaged', 3)
  }
  if (data.bibshape) bank.part(key + ':base', bank.find(lower(data.bibshape)), 0, palette)
  for (const suffix of ['', 'damaged']) {
    const state = suffix ? ':damaged' : ''
    for (const [component, label] of Object.entries(components)) {
      const id = lower(data[component + suffix])
      if (!id) continue
      // An explicit but unregistered damaged animation takes the layer
      // away. A missing Damaged key keeps the ordinary animation instead.
      if (
        registered?.size &&
        /^(idle|active|super|special|production)anim/.test(component) &&
        !registered.has(id)
      ) {
        if (suffix) (style.hiddenDamaged ??= []).push(label)
        continue
      }
      const cfg = art.get(id) ?? {}
      // Demand-loaded NewTheater animations try the theater and generic
      // letters only. CAPOFGL_A has a timer but no matching CT/CG sheet.
      const sprite = bank.find(
        lower(cfg.image || id),
        true,
        false,
        yes(cfg.newtheater) && yes(cfg.demandload),
      )
      const sheet = bank.get(sprite)
      if (!sheet) continue
      // An even frame count does not imply a shadow plane. Several
      // civilian flags use every frame. Door cutouts are paired states.
      const paired = yes(cfg.shadow) || ['apron', 'roof', 'open', 'roofopen'].includes(label)
      const count = paired && sheet.length % 2 === 0 ? Math.max(1, sheet.length / 2) : sheet.length
      const { frames, timing } = strip(cfg, count, true)
      // Land repair arms switch strips on End, before the generic
      // one-tick terminal pose. The outpost starts at 1 inside a pair
      // of equal halves. Its first damaged frame is already at End.
      if (
        (label === 'special' || label === 'special3') &&
        yes(rule.unitrepair) &&
        !yes(rule.naval) &&
        timing.lastTick &&
        timing.rate
      ) {
        const start = frames[0]!
        const stop = int(cfg.end)
        const steps = start === 1 && stop * 2 === count ? stop - start : stop
        if (steps > 0) {
          frames.length = Math.min(steps, frames.length)
          timing.end = frames.length
          delete timing.lastTick
        }
      }
      const layer = key + ':' + label + state
      // A disabled service and an animation with its timer stopped are
      // separate states. GAAIRC keeps all three layers in a blackout.
      if (yes(rule.powered) && yes(data[component + 'powered'] ?? 'yes')) timing.powered = true
      if (yes(data[component + 'poweredlight'])) timing.poweredLight = true
      if (yes(data[component + 'garrisoned'])) timing.garrisoned = true
      timing.sort = int(data[component + 'ysort'])
      animate(
        bank,
        layer,
        sprite,
        preview ? frames.slice(0, 1) : frames,
        yes(cfg.usecelldrawer) ? 'iso' : palette,
        timing,
        yes(cfg.shadow) ? count : 0,
      )
      // Some art entries omit the damaged variant although the SHP still
      // contains both static states followed by their shadow frames.
      if (
        !suffix &&
        count === 2 &&
        !data[component + 'damaged'] &&
        ['open', 'roofopen', 'roof', 'apron'].includes(label)
      ) {
        bank.part(layer + ':damaged', sprite, 1, palette)
      }
      const list = bank.index.sequences[layer]
      if (!list) continue
      if (label === 'charge' && !bank.index.frames[key + state]) bank.alias(key + state, list[0]!)
      if (bunker && (label === 'special' || label === 'special2')) {
        const part = key + (label === 'special' ? ':front' : ':back')
        bank.alias(part + state, list[0]!)
        bank.alias(part + ':raised' + state, list[timing.loop]!)
        if (label === 'special2' && !bank.index.frames[key + state]) bank.alias(key + state, list[0]!)
      }
      if (!bank.index.frames[key + state + ':shadow'] && yes(cfg.shadow))
        bank.alias(key + state + ':shadow', bank.index.sequences[layer + ':shadow']?.[0] ?? '')
    }
  }
  const layers = ['anim0', 'anim6', 'anim1', 'anim2', 'anim3', 'anim4']
  const order = (label: string) => bank.index.animations?.[key + ':' + label]?.sort ?? 0
  style.layerOrder = layers
    .filter(
      (label) =>
        bank.index.animations?.[key + ':' + label] ||
        bank.index.animations?.[key + ':' + label + ':damaged'],
    )
    .sort((a, b) => order(a) - order(b))
  if (!preview && data.buildup) {
    const make = bank.find(lower(data.buildup))
    const length = Math.floor((bank.get(make)?.length ?? 0) / 2)
    if (length)
      animate(
        bank,
        key + ':make',
        make,
        range(length),
        palette,
        timed(length / Math.max(1, buildTicks), length, 1),
        length,
      )
  }
  turretArt(bank, key, lower(data.image), rule, data, style, true)
}
