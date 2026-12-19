import { tr, localTable } from '@ra2remake/view/mods/language.js'
import { broadcastGroups } from './broadcasts.js'
import type { Client } from './client.js'
import { button, select, element } from './client.js'
import type { Media } from './media.js'
import { launchSounds } from './feedback.js'
import { chooseSample, preview, previewVolume, stopPreview } from './mixer.js'

const names: Record<string, string> = localTable(() => ({
  voiceselect: tr('选择'),
  voicemove: tr('移动'),
  voiceattack: tr('攻击'),
  voicefeedback: tr('受伤'),
  voicespecialattack: tr('特殊攻击'),
  voicesecondaryweaponattack: tr('副武器'),
  voiceenter: tr('进入'),
  voicecapture: tr('占领'),
  voiceharvest: tr('采矿'),
  voicedeploy: tr('部署'),
  voiceselectdeactivated: tr('断电选择'),
  voiceselectenslaved: tr('受控选择'),
  deploysound: tr('展开'),
  undeploysound: tr('收起'),
  createsound: tr('出场'),
  diesound: tr('阵亡'),
  movesound: tr('行进'),
  sinkingsound: tr('沉没'),
  voicecrashing: tr('坠机呼叫'),
  impactlandsound: tr('坠地'),
  impactwatersound: tr('落水'),
  crashingsound: tr('坠毁'),
  crushsound: tr('碾压'),
  chronoinsound: tr('超时空到达'),
  chronooutsound: tr('超时空离开'),
  ambientsound: tr('环境音'),
  enterwatersound: tr('入水'),
  leavewatersound: tr('出水'),
  entertransportsound: tr('登车'),
  leavetransportsound: tr('下车'),
  workingsound: tr('运转'),
  notworkingsound: tr('停机'),
  damagesound: tr('受损'),
  turretrotatesound: tr('炮塔转动'),
  createunitsound: tr('生产'),
  activatesound: tr('启用'),
  deactivatesound: tr('停用'),
  movementstartsound: tr('启动'),
  movementendsound: tr('停止'),
  movestartsound: tr('启动'),
  movestopsound: tr('停止'),
  entersound: tr('登载'),
  leavesound: tr('离开'),
  damagingsound: tr('损伤'),
  startsound: tr('启动'),
  cloaksound: tr('隐形'),
  decloaksound: tr('现身'),
  auxsound1: tr('辅助音 1'),
  auxsound2: tr('辅助音 2'),
  fearfulsound: tr('惊慌'),
  voicefear: tr('恐惧'),
  voicespecialattack2: tr('特殊攻击 2'),
  powersound: tr('供电'),
  landingsound: tr('着陆'),
  takeoffsound: tr('起飞'),
  voicecreated: tr('出场应答'),
  voicemove2: tr('移动 2'),
  voicespecial: tr('特殊应答'),
  voicedeath: tr('阵亡应答'),
}))
const topics: Record<string, string> = localTable(() => ({
  psicorpse: tr('心灵部队'),
  hoveryuri: tr('悬浮尤里'),
  forceshieldall: tr('盟军力场护盾'),
  forceshieldsov: tr('苏军力场护盾'),
  forceshieldyur: tr('尤里力场护盾'),
  forceshieldyuri: tr('尤里力场护盾'),
  spyplane: tr('侦察机'),
  paratrooper: tr('伞兵'),
}))

export class ReviewAudio {
  private readonly last = new Map<string, string>()
  private readonly volume = element<HTMLInputElement>('rv-volume')
  private readonly state = element('rv-current')
  private readonly book
  constructor(
    g: Client,
    private readonly media: Media,
    volume: number,
  ) {
    this.book = g.sprites.sounds
    this.volume.value = String(volume)
    const side = select('rv-faction'),
      lines = select('rv-eva'),
      start = button('rv-listen')
    const refresh = () => {
      const current = lines.value || 'lowpower'
      const events = broadcastGroups(Object.keys(this.book?.eva[side.value] ?? {}))
      lines.replaceChildren()
      for (const [title, rows] of events) {
        const header = document.createElement('optgroup')
        header.label = title
        for (const [key, label] of rows)
          header.append(new Option(label === key ? key : label + ' · ' + key, key))
        lines.append(header)
      }
      const guidesList = document.createElement('optgroup')
      guidesList.label = tr('单位和战术讲解')
      for (const item of this.book?.briefings ?? []) {
        if (item.speaker !== side.value) continue
        const name = item.unit ? g.label(item.unit) : (topics[item.topic] ?? item.topic)
        guidesList.append(new Option(name + ' · ' + item.topic, item.clip))
      }
      if (guidesList.children.length) lines.append(guidesList)
      if (Array.from(lines.options).some((o) => o.value === current)) lines.value = current
      lines.disabled = start.disabled = !lines.options.length
    }
    for (const option of Array.from(side.options)) {
      if (!Object.keys(this.book?.eva[option.value] ?? {}).length) option.remove()
    }
    side.onchange = refresh
    start.onclick = () => {
      const clip = lines.value.startsWith('sample:')
        ? lines.value
        : this.book?.eva[side.value]?.[lines.value]
      if (clip) this.play(clip)
    }
    refresh()
    button('rv-stop').onclick = () => this.stop()
    this.volume.oninput = () => {
      if (!this.level) this.stop()
      else previewVolume(this.level)
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.stop()
    })
  }
  private get level() {
    return this.volume.valueAsNumber
  }
  stop() {
    stopPreview()
    this.state.textContent = this.level ? tr('点按声音按钮试听') : tr('试听音量已关闭')
  }
  private play(clip: string) {
    if (!this.level) {
      this.stop()
      return
    }
    this.state.textContent = tr('试听 · {0}', clip.replace(/^sample:/, ''))
    void preview(this.media, this.level, clip)
  }
  private sample(container: HTMLElement, title: string, id?: string) {
    if (!id) return
    const group = this.book?.groups[id]
    if (!group?.clips.length) return
    const button = document.createElement('button')
    button.textContent = title
    button.title = tr('{0} · {1} 段', id, group.clips.length)
    button.onclick = () => {
      const clip = chooseSample(group, this.last.get(id)) ?? group.clips[0]!
      this.last.set(id, clip)
      this.play(clip)
    }
    container.append(button)
  }
  actor(g: Client, type: string) {
    this.stop()
    const host = element('rv-voices')
    host.replaceChildren()
    const sounds = g.sprites.actor(type)?.sounds ?? {}
    for (const [slot, id] of Object.entries(sounds)) this.sample(host, names[slot] ?? slot, id)
    const special = g.catalog[type]?.special
    if (special) this.sample(host, tr('启动'), launchSounds[special])
    for (const guide of this.book?.briefings ?? []) {
      if (guide.unit !== type) continue
      const b = document.createElement('button')
      b.className = 'rv-briefing'
      b.textContent = guide.speaker === 'soviet' ? tr('苏军讲解') : tr('盟军讲解')
      b.title = guide.topic
      b.onclick = () => this.play(guide.clip)
      host.append(b)
    }
    element('rv-total').textContent = tr('{0} 项', host.childElementCount)
    if (!host.childElementCount) host.textContent = tr('没有独立的声音配置')
  }
  weapon(g: Client, type: string, weapon: string) {
    const host = element('rv-reports')
    host.replaceChildren()
    const trace = g.sprites.trace(weapon)
    for (const [i, id] of (trace?.report ?? []).entries())
      this.sample(host, i ? tr('开火 {0}', i + 1) : tr('开火'), id)
    this.sample(host, tr('命中'), trace?.impactReport)
    this.sample(host, tr('落水'), trace?.splashReport)
    const gun = g.rules.strategy!.weapons[weapon]
    if (gun?.detonation) this.sample(host, tr('引爆'), g.sprites.trace(gun.detonation)?.impactReport)
    if (gun?.effect === 'airstrike') {
      const missile = g.catalog[type]?.strikeTeam?.weapon
      if (missile) this.sample(host, tr('导弹'), g.sprites.trace(missile)?.report?.[0])
    }
  }
}
