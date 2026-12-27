import { tr, localTable } from '@ra2remake/view/mods/language.js'
import { button, clock, element, countryName, input, select } from './client.js'
import type { Client } from './client.js'
import type { Lane } from '@ra2remake/engine/modules/tactics/api.js'

const kinds: Record<Lane, string> = localTable(() => ({
  structure: tr('建筑'),
  defense: tr('防御'),
  infantry: tr('步兵'),
  vehicle: tr('战车'),
  aircraft: tr('飞机'),
  naval: tr('舰船'),
}))
const tokens: Record<string, string> = localTable(() => ({
  power: tr('电厂'),
  proc: tr('矿厂'),
  barracks: tr('兵营'),
  factory: tr('战车工厂'),
  tech: tr('作战实验室'),
  radar: tr('雷达'),
  'stolen-soviet': tr('窃取苏联科技'),
  'stolen-allies': tr('窃取盟军科技'),
  'stolen-yuri': tr('窃取尤里科技'),
}))
const reasons: Record<string, string> = localTable(() => ({
  TECH_LEVEL: tr('超出本局等级'),
  COUNTRY: tr('国家限定'),
  BUILD_LIMIT: tr('已达建造上限'),
  NO_FACTORY: tr('缺少生产设施'),
  NO_PAD: tr('停机位已满'),
  SUPER_DISABLED: tr('已禁用超级武器'),
}))

export type Narrate = (clip?: string, done?: () => void) => void
export function research(game: Client, queue: (id: string, lane: Lane) => void, narrate: Narrate) {
  const search = input('findProduct'),
    filter = select('treeFilter')
  const dialog = element<HTMLDialogElement>('tree'),
    list = element('treeList')
  let speaking: HTMLButtonElement | undefined
  let displayed = ''
  const key = () => game.player + '/' + game.budget.available.join(',')
  const stop = () => {
    if (speaking) narrate()
  }
  dialog.onclose = stop
  function refresh() {
    stop()
    displayed = key()
    const data = game.budget,
      available = new Set(data.available)
    const front = game.rules.map.match?.front
    const unlocks = new Map<string, number>()
    for (const tier of front?.tiers ?? [])
      for (const id of [...tier.units, ...(tier.exclusive[data.country] ?? [])])
        if (!unlocks.has(id)) unlocks.set(id, tier.at)
    const ids = front
      ? [...unlocks.keys()]
      : [...new Set([...data.available, ...Object.keys(data.locked)])]
    const word = (token: string) => tokens[token] ?? game.label(token)
    const term = search.value.trim().toLowerCase()
    const active = filter.value
    const rows = ids
      .filter((id) => {
        const def = game.catalog[id]!
        if ((active === 'open' && !available.has(id)) || (active === 'closed' && available.has(id)))
          return false
        if (active !== 'all' && active !== 'open' && active !== 'closed' && def.group !== active)
          return false
        return (game.label(id) + ' ' + id + ' ' + (front ? '' : def.requires.flat().map(word).join(' ')))
          .toLowerCase()
          .includes(term)
      })
      .sort(
        (a, b) =>
          (unlocks.get(a) ?? game.catalog[a]!.tech) - (unlocks.get(b) ?? game.catalog[b]!.tech) ||
          game.rules.units[a]!.cost - game.rules.units[b]!.cost,
      )
    list.replaceChildren()
    const bonus = front?.bonuses[data.country]
    element('treeInfo').textContent = front
      ? tr(
          '{0} · 每秒 +${1} · 击杀赏金 {2}% · 开局奖励 ${3}',
          countryName(data.country),
          front.income + (bonus?.income ?? 0),
          front.bounty + (bonus?.bounty ?? 0),
          bonus?.credits ?? 0,
        )
      : tr(
          '{0} · 等级 {1} · 已解锁 {2} / {3}',
          countryName(data.country),
          game.rules.map.match!.tech,
          available.size,
          ids.length,
        )
    for (const id of rows) {
      const def = game.catalog[id]!,
        type = def.group as Lane,
        price = data.prices[id] ?? game.rules.units[id]!.cost
      const row = document.createElement('div')
      const open = available.has(id)
      row.className = 'treeRow' + (open ? ' enabled' : '')
      const image = game.sprites.icon(id)
      const icon = document.createElement('canvas')
      icon.width = 60
      icon.height = 48
      if (image) icon.getContext('2d')!.drawImage(image, 0, 4, 60, 38)
      row.append(icon)
      function column(main: string, sub: string) {
        const col = document.createElement('div'),
          title = document.createElement('strong'),
          text = document.createElement('span')
        title.textContent = main
        text.textContent = sub
        col.append(title, text)
        row.append(col)
        return col
      }
      const identity = column(game.label(id), kinds[type] + ' · ' + id.toUpperCase())
      const options = game.sprites.sounds?.briefings?.filter((b) => b.unit === id)
      const guide = options?.find((b) => b.speaker === data.faction) ?? options?.[0]
      if (guide) {
        const play = document.createElement('button')
        const label = tr('▶ {0}讲解', guide.speaker === 'soviet' ? tr('苏军') : tr('盟军'))
        play.className = 'treeBriefing'
        play.type = 'button'
        play.textContent = label
        play.disabled = game.quiet
        play.title = game.quiet ? tr('请先按 M 开启音效') : game.label(id) + ' · ' + guide.topic
        play.onclick = () => {
          const repeat = speaking === play
          stop()
          if (repeat) return
          speaking = play
          play.textContent = tr('■ 停止讲解')
          narrate(guide.clip, () => {
            play.textContent = label
            if (speaking === play) speaking = undefined
          })
        }
        identity.append(play)
      }
      const at = unlocks.get(id) ?? 0
      const requirements = front
        ? at
          ? tr('{0} 解锁', clock(at, game.rules.tickRate))
          : tr('开局可用')
        : def.requires.map((f) => f.map(word).join(tr(' 或 '))).join(tr('、'))
      const country = front
        ? front.tiers.some((t) => t.exclusive[data.country]?.includes(id))
          ? countryName(data.country)
          : ''
        : def.countries.map((k) => countryName(k)).join(tr('、'))
      column(
        requirements || tr('无额外前置条件'),
        [
          front ? '' : tr('等级 {0}', def.tech),
          '$' + price,
          def.power ? tr('电力 {0}{1}', def.power > 0 ? '+' : '', def.power) : '',
          country ? tr('限定 {0}', country) : '',
        ]
          .filter(Boolean)
          .join('  ·  '),
      )
      const reason = data.locked[id] ?? '',
        state = document.createElement('button')
      state.disabled = !open || data.eliminated
      state.textContent = open
        ? tr('加入生产')
        : front && game.time <= at
          ? tr('尚未解锁')
          : reason.startsWith('REQUIRES ')
            ? tr('需要 {0}', reason.slice(9).split('|').map(word).join(tr(' 或 ')))
            : (reasons[reason] ?? reason)
      state.onclick = () => {
        dialog.close()
        queue(id, type)
      }
      row.append(state)
      list.append(row)
    }
    if (!rows.length) list.textContent = tr('没有符合筛选条件的项目')
    list.scrollTop = 0
  }
  button('treeButton').onclick = () => {
    search.value = ''
    filter.value = 'all'
    refresh()
    dialog.showModal()
    search.focus()
  }
  search.oninput = refresh
  filter.onchange = refresh
  // Online time keeps advancing while the tree is open.
  return () => {
    if (dialog.open && game.rules.map.match?.front && displayed !== key()) {
      const top = list.scrollTop
      refresh()
      list.scrollTop = top
    }
  }
}
