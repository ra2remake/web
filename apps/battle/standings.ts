import { language, tr } from '@ra2remake/view/mods/language.js'
import { type Client, countryName, select } from './client.js'

// Count the actual owners on the current frame, including captured factories.
// Keep a zero column for each map technology even after it has been destroyed.
export function inventory(game: Pick<Client, 'rules' | 'view' | 'catalog'>) {
  const { rules, view, catalog } = game
  const sites = new Set<string>()
  const counts = new Map<number, Map<string, number>>()
  for (const id of rules.map.players) counts.set(id, new Map())
  for (const { type } of rules.map.spawns)
    if (rules.units[type]?.tags.includes('tech-site')) sites.add(type)
  for (const { owner, type, combat } of view.rows) {
    if (combat?.missile) continue
    const tags = rules.units[type]?.tags
    if (!tags) continue
    const site = tags.includes('tech-site')
    if (site) sites.add(type)
    const house = counts.get(owner)
    if (!house) continue
    const product = catalog[type]!
    if ((tags.includes('miner') && !tags.includes('worker')) || tags.includes('slave-mine'))
      house.set('miner', (house.get('miner') ?? 0) + 1)
    if (product.producers.includes('vehicle')) house.set('factory', (house.get('factory') ?? 0) + 1)
    if (product.provides.includes('tech')) house.set('lab', (house.get('lab') ?? 0) + 1)
    if (site) house.set(type, (house.get(type) ?? 0) + 1)
  }
  return { sites, counts }
}

function part(parent: HTMLElement, name: string, title = '') {
  const node = document.createElement('span')
  node.className = name
  if (title) node.title = title
  parent.append(node)
  return node
}
function text(node: HTMLElement, value: string) {
  if (node.textContent !== value) node.textContent = value
}

// Keep the controls stable across money ticks so touch scrolling, keyboard
// focus and clicks survive a live refresh.
export class Standings {
  private key = ''
  private rows = new Map<number, ReturnType<Standings['makeRow']>>()
  constructor(private readonly host: HTMLElement) {}
  private makeRow(g: Client, player: number, columns: string[]) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.player = String(player)
    button.style.setProperty('--player', g.colors[player]!)
    const match = g.rules.map.match!
    const name = g.online?.start.room.seats[player - 1]?.user ?? countryName(match.countries[player]!)
    const team = match.teams[player]
    const label = name + (team ? tr(' ({0}队)', team) : '')
    button.title = tr('跟随 {0}', player + '  ' + label)
    button.onclick = () => {
      const seat = select('seat')
      seat.value = String(player)
      seat.dispatchEvent(new Event('change'))
    }
    const first = part(button, 'watchLine')
    const nameplate = part(first, 'watchPlayer')
    const cash = part(first, 'watchCash', tr('资金'))
    const second = part(button, 'watchLine')
    const income = part(second, 'watchIncome', tr('累计收入'))
    const power = part(second, 'watchPower', tr('用电量 / 供电量'))
    const assets = part(button, 'watchAssets')
    const labels: Record<string, [string, string]> = {
      miner: [tr('矿车'), tr('矿车')],
      factory: [tr('车厂'), tr('战车工厂')],
      lab: [tr('实验室'), tr('作战实验室')],
      caoild: [tr('油井'), g.label('caoild')],
    }
    const amounts = columns.map((id) => {
      const [short, label] = labels[id] ?? [g.label(id), g.label(id)]
      const item = part(assets, 'watchItem', label)
      item.append(short, ' ')
      return part(item, 'watchAmount')
    })
    this.host.append(button)
    return { button, nameplate, label, cash, power, income, amounts }
  }
  sync(g: Client) {
    const { sites, counts } = inventory(g)
    const columns = ['miner', 'factory', 'lab', ...sites]
    const key = [language, ...columns].join('/')
    if (this.key !== key) {
      this.key = key
      this.host.replaceChildren()
      this.rows.clear()
      for (const player of g.match.players) this.rows.set(player, this.makeRow(g, player, columns))
    }
    for (const { player, credits, income, supply, demand, low } of g.view.info.standings ?? []) {
      const row = this.rows.get(player)!
      const out = g.budget.eliminatedPlayers.includes(player)
      row.button.classList.toggle('eliminated', out)
      text(row.nameplate, player + '  ' + (out ? tr('已淘汰') + ' · ' : '') + row.label)
      text(row.cash, '$' + credits.toLocaleString(language))
      text(row.income, tr('收入 {0}', income.toLocaleString(language)))
      text(row.power, demand + '/' + supply)
      row.power.classList.toggle('low', low)
      const house = counts.get(player)!
      columns.forEach((id, i) => text(row.amounts[i]!, String(house.get(id) ?? 0)))
    }
  }
}
