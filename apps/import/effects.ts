import type { Point } from '@ra2remake/engine/modules/tactics/model.js'
import { CELL } from '@ra2remake/engine/modules/tactics/model.js'
import type { Fields } from '@ra2remake/engine/packages/contracts/data.js'
import type { Section } from './weapons.js'
import type { ActorStyle, TraceStyle } from '@ra2remake/view/apps/bridge.js'
import type { Bank } from './bank.js'
import { animate, strip } from './animation.js'
import type { Ini } from './ww.js'
import { int, lower, names, num, yes, weaponSection } from './weapons.js'

// [ColorAdd] is indexed by declaration order. Components are RGB565
// masks, independent of the shooter's IsHouseColor beam.
export function laserTargetColor(rules: Ini) {
  const index = int(rules.get('audiovisual')?.lasertargetcolor, 4)
  const raw = Object.values(rules.get('coloradd') ?? {})[index]
  if (raw === undefined) return 0xc00000
  const parts = raw.split(',').map(Number)
  if (
    parts.length !== 3 ||
    parts.some((v, i) => !Number.isInteger(v) || v < 0 || v > (i === 1 ? 63 : 31))
  )
    return 0xc00000
  return (parts[0]! << 19) | (parts[1]! << 10) | (parts[2]! << 3)
}

// All names are only used by the art endpoint. An absent effect must
// never change the command stream or the timing of an impact.
export function specialArt(rules: Ini) {
  const g = { ...rules.get('audiovisual'), ...rules.get('general') }
  const combat = rules.get('combatdamage') ?? {}
  return {
    stormCloud: names(g.weatherconclouds)[0] || 'wccloud1',
    stormBolt: names(g.weatherconbolts)[0] || 'wclbolt1',
    storm: lower(g.weatherconboltexplosion || 'explolb'),
    controlCloud: lower(g.dominatorfirstanim || 'pdfxcld'),
    control: lower(g.dominatorsecondanim || 'pdfxloc'),
    teleport: lower(g.chronoblastdest || 'chronotg'),
    shield: lower(g.ironcurtaininvokeanim || 'ironblst'),
    force: lower(g.forceshieldinvokeanim || 'forcshld'),
    mutate: lower(g.infantrymutate || 'gendeath'),
    warpAway: lower(g.warpaway || 'warpaway'),
    warpOut: lower(g.warpout || 'warpout'),
    warpIn: lower(g.warpin || 'warpin'),
    acquired: lower(combat.controlledanimationtype || 'mindanim'),
    drain: lower(combat.drainanimationtype || 'diskray'),
    ring: 'ring',
    target: lower(g.dropzoneanim || 'beacon'),
  }
}

export function actorStyle(d: Section, art: Section, appearance?: Fields): ActorStyle {
  const sounds: Record<string, string> = {}
  for (const [key, value] of Object.entries(d)) {
    if (value && /^(?:voice\w+|auxsound[12])$|sound$/.test(key)) sounds[key] = lower(value)
  }
  // A presentation-only mod may deliberately silence an inherited cue.
  const overrides = appearance?.sounds
  if (overrides && typeof overrides === 'object' && !Array.isArray(overrides)) {
    for (const [k, v] of Object.entries(overrides)) if (typeof v === 'string') sounds[lower(k)] = lower(v)
  }
  const windows: Point[] = []
  const mounts: ActorStyle['mounts'] = {}
  const fireOffsets: ActorStyle['fireOffsets'] = []
  for (const [key, raw] of Object.entries(art)) {
    if (key.endsWith('flh')) {
      const [x, y, z] = names(raw).map(Number)
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        const slot = key.replace(/(?:fire)?flh$/, '')
        mounts[slot] = [x!, y!, z!]
        const gun = lower(d[slot])
        if (gun) mounts['gun:' + gun] = mounts[slot]!
      }
    } else if (/^muzzleflash\d+$/.test(key)) {
      const [x, y] = names(raw).map(Number)
      if (Number.isFinite(x) && Number.isFinite(y)) windows.push({ x: x!, y: y! - 15 })
    } else if (/^damagefireoffset\d+$/.test(key)) {
      const [x, y] = names(raw).map(Number)
      if (Number.isFinite(x) && Number.isFinite(y)) fireOffsets.push({ x: x!, y: y! - 15 })
    }
  }
  // WeaponN and EliteWeaponN use the same numbered ART barrel.
  for (const [slot, offset] of Object.entries(mounts)) {
    if (slot.startsWith('gun:')) continue
    const gun = lower(d['elite' + slot])
    if (gun) mounts['gun:' + gun] ??= offset
  }
  const [pixelX, pixelY] = names(art.primaryfirepixeloffset).map(Number)
  const lift = Math.min(
    160,
    Math.max(16, Math.round((int(d.jumpjetheight, 500) * Math.sqrt(3 / 4) * 42.43) / 256)),
  )
  return {
    ...(d.captureevaevent ? { captureEva: lower(d.captureevaevent).replace(/^eva_/, '') } : {}),
    sounds,
    lift,
    turn: Math.max(0, Math.min(128, num(d.rot))) / 32,
    steady: yes(d.jumpjetnowobbles),
    ...(yes(art.isanimdelayedfire) ? { delayedFire: true } : {}),
    ...(windows.length ? { windows } : {}),
    ...(lower(art.sequence) === 'gisequence' && appearance?.deathByDeployment !== false
      ? { deathByDeployment: true }
      : {}),
    nonHuman: yes(d.nothuman) || yes(d.animal),
    explosions: names(d.explosion).filter((id) => id !== 'none'),
    fireOffsets,
    mounts,
    ...(Number.isFinite(pixelX) && Number.isFinite(pixelY)
      ? { muzzleShift: { x: pixelX!, y: pixelY! } }
      : {}),
    secondary: [lower(d.secondary), lower(d.elitesecondary)].filter(Boolean).map((id) => 'gun:' + id),
  }
}

function rgb(value?: string) {
  const channels = names(value).map(Number)
  if (channels.length === 3 && channels.every((n) => Number.isInteger(n) && n >= 0 && n <= 255))
    return '#' + channels.map((n) => n.toString(16).padStart(2, '0')).join('')
  return undefined
}

export function weaponArt(bank: Bank, art: Ini, rules: Ini, weapons: Fields) {
  const styles: Record<string, TraceStyle> = {}
  bank.index.traces = styles
  const loaded = new Set<string>()
  for (const [id, definition] of Object.entries(weapons)) {
    const d = weaponSection(rules, id.slice(4))
    if (!d) continue
    const weapon = definition as Fields,
      bullet = rules.get(lower(d.projectile)) ?? {}
    const effect = String(weapon.effect)
    const style: TraceStyle = (styles[id] = {})
    const nameKey = id.slice(4).replace(/e$/, '')
    const spawned: Record<string, string> = {
      v3launcher: 'v3',
      dredlauncher: 'dmisl',
      cruiselauncher: 'cmisl',
    }
    const rocket = spawned[nameKey]
    const bomb =
      nameKey === 'hornetlauncher'
        ? rules.get('hornetbomb')
        : nameKey === 'aswlauncher'
          ? rules.get('aswbomb')
          : undefined
    const combat = rules.get('combatdamage') ?? {}
    const head =
      rules.get(
        lower(
          rocket
            ? combat[rocket + (id.endsWith('e') ? 'elite' : '') + 'warhead']
            : bomb?.warhead || d.warhead,
        ),
      ) ?? {}
    const voice = rules.get('audiovisual') ?? {}
    const plane = bomb ? (nameKey === 'hornetlauncher' ? 'hornet' : 'asw') : undefined
    const model = rocket === 'v3' ? 'v3rocket' : rocket || plane
    const launcher = model ? rules.get(model)?.auxsound1 : undefined
    const fallback =
      weapon.mode === 'control'
        ? voice.yurimindcontrolsound
        : effect === 'bomb'
          ? voice.bombattachsound
          : effect === 'prism'
            ? 'prismtankattack'
            : effect === 'airstrike'
              ? 'borisairstrikevoice'
              : undefined
    const other: Record<string, string> = {
      shovel: 'slaveattack',
      prismsupport: 'prismtowerpowerup',
      flare: 'borisairstrikevoice',
      mummypunch: 'mummyattack',
      mummysmash: 'mummyattack',
      terrorbomb: 'terroristattack',
      crterrorbomb: 'terroristattack',
      barrelexplosion: 'explosionbarrel',
      oilexplosion: 'explosionbarrel',
      nukepayload: 'nukeexplosion',
      'dominator-blast': 'psychicdominatoractivate',
    }
    const loop =
      effect === 'drain' ? art.get(lower(combat.drainanimationtype || 'diskray'))?.startsound : undefined
    const aircraftCall = effect === 'airstrike' ? voice.airstrikeattackvoice : undefined
    style.report = names(
      loop || aircraftCall || d.report || launcher || bomb?.report || fallback || other[nameKey],
    ).filter((x) => x !== 'none')
    if (weapon.homing && !yes(d.issonic)) style.homing = true
    style.flash = names(d.anim)
    if (d.occupantanim) style.occupiedFlash = lower(d.occupantanim)
    if ((effect === 'squid' || weapon.mode === 'control') && style.flash[0])
      style.targetFlash = style.flash[0]
    if (yes(d.ishousecolor)) style.houseColor = true
    if (yes(d.bright)) style.bright = true
    if (yes(bullet.inviso)) style.invisible = true
    if (yes(bullet.underwater) || lower(bullet.image) === 'subt') style.torpedo = true
    style.infDeath = /^(oilexplosion|barrelexplosion|miragegun|psychicjab|ucpsychicjab)e?$/.test(
      id.slice(4),
    )
      ? 4
      : int(head.infdeath)
    if (effect === 'squid') style.path = 'grapple'
    else if (rocket) {
      style.path = 'rocket'
      style.smoke = 'v3trail'
      // Render each cruise missile from its own voxel. Pitch changes
      // during tilt, climb and terminal dive are independent of yaw.
      const g = rules.get('general') ?? {}
      const prefix = rocket === 'v3' ? 'v3rocket' : rocket
      style.tilt = {
        steps: 24,
        pause: Math.max(0, int(g[prefix + 'pauseframes'])),
        initial: num(g[prefix + 'pitchinitial'], 0.21),
        final: num(g[prefix + 'pitchfinal'], 0.5),
        body: num(g[prefix + 'bodylength'], 256),
      }
    } else if (bomb) style.path = nameKey === 'hornetlauncher' ? 'hornet' : 'osprey'
    else if (yes(d.issonic)) style.path = 'sonic'
    else if (yes(d.disklaser)) style.path = 'disc'
    else if (effect === 'chaos') style.path = 'gas'
    else if (effect === 'pulse' || effect === 'radiation') style.path = effect
    else if (effect === 'bite' || effect === 'infest') style.path = 'jump'
    if (yes(d.iselectricbolt)) {
      // Both primary bolts and the alternate, charged shot remain
      // fully visible on 17 successive tactical surfaces.
      Object.assign(style, {
        beam: 'bolt',
        color: yes(d.isalternatecolor) ? '#ffff50' : '#5050ff',
        duration: 17,
      })
    } else if (yes(d.islaser) || yes(d.disklaser)) {
      Object.assign(style, {
        beam: 'light',
        color: rgb(d.laserinnercolor) ?? '#ff3636',
        duration: Math.max(1, Math.min(127, int(d.laserduration, 8))),
        ...(yes(d.isbiglaser) ? { bigLaser: true } : {}),
        ...(!head.animlist ? { noImpact: true } : {}),
      })
    } else if (yes(d.isradbeam) || yes(d.ismagbeam) || effect === 'drain') {
      Object.assign(style, {
        beam: 'wave',
        color:
          effect === 'erase'
            ? '#72ecff'
            : yes(d.ismagbeam)
              ? (rgb(voice.magnabeamcolor) ?? '#ffc8ff')
              : effect === 'drain'
                ? '#e36dff'
                : '#66fa52',
        duration: 10,
      })
    } else if (weapon.mode === 'control') {
      Object.assign(style, { beam: 'psi', color: '#ce68ff', duration: 9 })
    }
    if (yes(d.ismagbeam)) style.magnetic = effect === 'tractor' ? 'tractor' : 'shake'
    style.impact =
      effect === 'drain'
        ? 'drain'
        : style.beam
          ? 'ring'
          : Number(weapon.damage) < 40
            ? 'piffpiff'
            : Number(weapon.radius) > CELL
              ? 'twlt050'
              : 'twlt026'
    const animations = names(head.animlist).map((name) => name.split(/\s+/)[0]!)
    const choose = (list: string[], step: number) =>
      list[Math.min(list.length - 1, Math.max(0, Math.floor(Number(weapon.damage) / step)))]
    style.impact = choose(animations, 25) ?? style.impact
    if (yes(head.conventional)) {
      const splash = choose(names(combat.splashlist), 50)
      if (splash) {
        style.splash = splash
        style.splashReport = lower(art.get(splash)?.report || voice.impactwatersound)
      }
    }
    if (effect === 'bomb') style.impact = 'bombcurs'
    if (effect === 'erase') style.impact = 'chronobm'
    if (effect === 'chaos') style.impact = 'cdgas'
    if (id === 'gun:debris-large' || id === 'gun:debris-small') {
      const raw = art.get(id === 'gun:debris-large' ? 'dbris1lg' : 'dbris1sm')
      const expire = lower(raw?.expireanim)
      // ART.INI references TWLT024. The stock sheet in the supplied
      // archive and the compatibility engine's landing effect are TWLT026.
      style.impact = expire === 'twlt024' && !art.has(expire) ? 'twlt026' : expire || 'twlt026'
    }
    const impact = art.get(style.impact)
    if (yes(impact?.scorch) || yes(impact?.crater)) style.scorch = true
    // Shell and missile craters depend on the projected weapon, never map state.
    if (
      !style.beam &&
      !style.torpedo &&
      !style.targetFlash &&
      Number(weapon.damage) > 0 &&
      (rocket || yes(bullet.arcing) || yes(bullet.vertical) || yes(impact?.crater))
    ) {
      const splash = Number(weapon.radius ?? 0) / CELL
      style.crater = Math.min(1.85, 0.52 + Math.sqrt(Number(weapon.damage)) / 30 + splash * 0.25)
    }
    const report = impact?.report
    if (report) style.impactReport = lower(report)
    if (effect === 'airstrike') {
      style.path = 'strike'
      style.targetColorAdd = laserTargetColor(rules)
      style.projectile = 'shot:bpln'
      if (!loaded.has('bpln')) bank.vehicle(style.projectile, ['bpln'])
      loaded.add('bpln')
      continue
    }
    if (style.beam) continue
    const key = model ? lower(rules.get(model)?.image || model) : lower(bullet.image)
    if (!key || key === 'none') continue
    const spec = art.get(key) ?? {},
      name = lower(spec.image || key)
    style.projectile = 'shot:' + name
    if (spec.trailer) style.smoke = lower(spec.trailer)
    if (yes(spec.uselinetrail)) style.trail = rgb(spec.linetrailcolor) ?? '#ebeafe'
    style.arc = rocket
      ? 130
      : plane
        ? 68
        : style.path === 'jump'
          ? 26
          : style.torpedo
            ? 0
            : yes(bullet.arcing)
              ? 24
              : yes(spec.flat)
                ? 0
                : 6
    if (loaded.has(name)) continue
    loaded.add(name)
    try {
      if (model || yes(spec.voxel)) {
        bank.vehicle(style.projectile, [name], 0, 0, false, style.tilt?.steps)
      } else {
        const file = bank.find(name, false),
          sheet = bank.get(file)
        if (!sheet) continue
        // The first 32 facings run counterclockwise from north.
        // A second set of 32 sprites, if present, is a shadow strip.
        const angles = yes(spec.rotates) ? Math.min(32, sheet.length) : 1
        bank.sequence(
          style.projectile,
          file,
          Array.from({ length: angles }, (_, n) => n),
          'unit',
        )
      }
    } catch (error) {
      bank.warn(key, error)
    }
  }
}

export function effectArt(bank: Bank, art: Ini, rules: Ini) {
  for (const name of ['nkmslup', 'nkmsldn']) bank.part('shot:' + name, bank.find(name, false), 0, 'unit')
  bank.vehicle('shot:pdplane', ['pdplane'])
  for (let i = 1; i <= 4; i++) {
    bank.part('scorch:' + i, bank.find('burnt0' + i, false, true), 0, 'iso')
    bank.part('crater:' + i, bank.find('crat0' + i, false), 0, 'unit')
  }
  bank.vehicle('fx:tire', ['tire'])
  // Theatre smudges are drawn from the rear tip of the foundation.
  for (const prefix of ['crater', 'burnt'])
    for (let i = 1; i <= 12; i++) {
      const id = prefix + String(i).padStart(2, '0')
      bank.part('ground:' + id, bank.find(id, false, true), 0, 'iso', 0, -15)
    }
  const standard = { ...rules.get('audiovisual'), ...rules.get('general') }
  const effects = new Map<string, string>(
    Object.entries({
      ...specialArt(rules),
      grapple: 'sqdg',
      harvest: 'oregath',
      ripple: 'wake2',
      spark: lower(standard.oretwinkle || 'twnk1'),
      wake: lower(standard.wake || 'wake1'),
      die3: lower(standard.infantryexplode || 's_bang34'),
      die4: lower(standard.flaminginfantry || 'flameguy'),
      die5: 'electro',
      die6: lower(standard.infantryheadpop || 'yuridie'),
      die7: lower(standard.infantrynuked || 'nukedie'),
      die8: lower(standard.infantryvirus || 'virusd'),
      die9: lower(standard.infantrymutate || 'gendeath'),
      die10: lower(standard.infantrybrute || 'brutdie'),
      parachute: lower(standard.parachute || 'parach'),
      chronoOut: lower(standard.chronoblast || 'chronofd'),
      chronoIn: lower(standard.chronoplacement || 'chronoar'),
      sparkle: lower(standard.chronosparkle1 || 'chronosk'),
      launch: lower(standard.nuketakeoff || 'nuketo'),
      emp: lower(standard.empulsesparkles || 'emp_fx01'),
    }),
  )
  for (const [type, ids] of [
    ['stormCloud', names(standard.weatherconclouds)],
    ['stormBolt', names(standard.weatherconbolts)],
  ] as const)
    for (let i = 1; i < Math.min(3, ids.length); i++) effects.set(type + i, ids[i]!)
  for (const [key, row] of Object.entries(rules.get('powerups') ?? {})) {
    const name = names(row)[1]
    if (name && name !== '<none>')
      effects.set(
        'crate-' + (key === 'healbase' ? 'heal' : key === 'firepower' ? 'firepower' : key),
        name,
      )
  }
  for (const [i, n] of names(standard.metallicdebris).slice(0, 20).entries()) effects.set('scrap' + i, n)
  for (const [i, n] of names(standard.deadbodies).slice(0, 6).entries()) effects.set('corpse' + i, n)
  const add = (id?: string) => {
    if (id && !effects.has(id)) effects.set(id, id)
  }
  for (const id of [
    'piff',
    'piffpiff',
    'twlt026',
    'twlt036',
    'twlt050',
    'twlt070',
    'twlt100',
    's_bang48',
    'smokey',
    'fire01',
    'fire02',
    'fire03',
    'nukeball',
    'nukeanim',
    'h2o_exp1',
    'h2o_exp2',
    'h2o_exp3',
    'tstimpct',
    'v3takoff',
    'v3trail',
    'bbblelrg',
    'ironfx',
    'yuricntl',
    'cdgas',
    'chronobm',
    'bombcurs',
  ])
    add(id)
  for (const style of Object.values(bank.index.traces ?? {})) {
    for (const id of [
      style.impact,
      style.splash,
      style.smoke,
      style.occupiedFlash,
      ...(style.flash ?? []),
    ])
      add(id)
  }
  for (const id of names(standard.metallicdebris)) add(id)
  for (const d of rules.values())
    for (const id of names(d.debrisanims)) if (yes(art.get(id)?.bouncer)) add(id)
  for (const id of [...effects.values()]) {
    add(lower(art.get(id)?.traileranim))
    add(lower(art.get(id)?.expireanim))
  }
  for (const actor of Object.values(bank.index.actors ?? {})) actor.explosions.forEach(add)
  for (const [label, id] of effects) {
    const cfg = art.get(id) ?? {}
    const file = bank.find(lower(cfg.image || id), yes(cfg.newtheater), yes(cfg.theater))
    try {
      const sheet = bank.get(file)
      if (!sheet) continue
      const shadow = yes(cfg.shadow)
      const count = shadow ? Math.floor(sheet.length / 2) : sheet.length
      const { frames, timing } = strip(cfg, count)
      const crater = yes(cfg.crater),
        scorch = yes(cfg.scorch)
      if (crater || scorch) {
        const force = yes(cfg.forcebigcraters)
        // 0x6B5E0E permits a 2x2 mark above 60x50, or when forced.
        const large =
          force ||
          frames.some((i) => {
            const bounds = sheet.frame(i)
            return bounds && bounds.width > 60 && bounds.height > 50
          })
        timing.smudge = { crater, scorch, large, force }
      }
      const k = 'fx:' + label
      const pal =
        id === 'smokey'
          ? 'smoke'
          : yes(cfg.altpalette) || id === 'harvestr'
            ? 'unit'
            : yes(cfg.usecelldrawer)
              ? 'iso'
              : 'anim'
      animate(bank, k, file, frames, pal, timing, shadow ? count : 0)
      const fade = yes(cfg.translucent)
      const alpha = Math.max(0, Math.min(100, int(cfg.translucency)))
      if (!fade && !alpha) continue
      for (const [i, n] of frames.entries()) {
        const name = k + '#' + n
        const src = bank.index.frames[name]
        if (!src) continue
        const copy: typeof src = [...src]
        copy[7] = Math.round(255 * (1 - (fade ? i / frames.length : alpha / 100)))
        bank.index.frames[name] = copy
      }
    } catch (error) {
      bank.warn('fx:' + id, error)
    }
  }
}
