import { OnlineLobby } from '@ra2remake/view/apps/online.js'
import type { Start, LobbyMessage } from '@ra2remake/client/index.js'
import { spectatorResources, stopSpectator } from './launcher.js'
import type { Client } from './client.js'

const meta = (name: string) =>
  document.querySelector<HTMLMetaElement>('meta[name="' + name + '"]')!.content
const origin = meta('spectator-parent')
const address = meta('battle-server')
const instanceId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
const lifetime = new AbortController()
const options = { signal: lifetime.signal }
let session: OnlineLobby | undefined
let game: Client | undefined
let target: { gameId: string; roomId: string } | undefined
let grant: Start['grant'] | undefined
let timer: number | undefined
let loading: number | undefined
let ended = false
const send = (type: string, data: object = {}) => {
  if (!lifetime.signal.aborted) parent.postMessage({ ...data, version: 1, type, instanceId }, origin)
}
const state = (phase: string) =>
  send('state', { ...target, phase, tick: game?.time ?? 0, grant: game?.online?.grant ?? grant ?? null })
function reset() {
  clearInterval(timer)
  clearTimeout(loading)
  session?.close()
  session = undefined
  game = undefined
  grant = undefined
  stopSpectator()
}
function fail(code: string, retryable = false) {
  if (ended) return
  if (retryable) state('reconnecting')
  reset()
  send('error', { code, retryable })
}
function dispose() {
  lifetime.abort()
  reset()
}
const resources = spectatorResources()
async function join(data: Record<string, unknown>) {
  const { gameId, roomId, ticket, focus } = data
  if (session || ended) return send('error', { code: 'ALREADY_INITIALIZED', retryable: false })
  if (
    typeof gameId !== 'string' ||
    typeof roomId !== 'string' ||
    typeof ticket !== 'string' ||
    typeof focus !== 'number' ||
    !Number.isInteger(focus)
  )
    return fail('INVALID_INIT')
  target = { gameId, roomId }
  state('loading')
  const assets = await resources
  if (lifetime.signal.aborted) return
  const update = (m: LobbyMessage) => {
    if (session !== current || ended) return
    switch (m.type) {
      case 'welcome':
        current.connection.send({ type: 'watch', room: roomId })
        break
      case 'begin':
        if (
          m.room.id !== roomId ||
          m.room.gameId !== gameId ||
          !m.grant.readOnly ||
          m.grant.focus !== focus
        )
          return fail('INVALID_GRANT')
        grant = m.grant
        state('loading')
        void assets
          .play(current, m)
          .then((client) => {
            if (current !== session) return
            clearTimeout(loading)
            game = client
            const report = () => {
              if (game?.match.ended || current.room?.phase === 'ended') {
                state('ended')
                ended = true
                clearInterval(timer)
              } else state(current.room?.phase === 'paused' ? 'reconnecting' : 'live')
            }
            report()
            if (!ended) timer = window.setInterval(report, 750)
          })
          .catch(() => {
            if (current === session) fail('RESOURCE_OR_RULE_MISMATCH')
          })
        break
      case 'error':
        if (game && ['FORBIDDEN_SEAT', 'RATE_LIMIT'].includes(m.code)) {
          send('error', { code: m.code, retryable: false })
          return
        }
        fail(m.code, ['INVALID_TICKET', 'TICKET_EXPIRED', 'SPECTATORS_FULL'].includes(m.code))
        break
      case 'disconnect':
        fail('CONNECTION_LOST', true)
        break
      case 'left':
        fail('ROOM_CLOSED')
        break
    }
  }
  const current: OnlineLobby = new OnlineLobby(assets.mods, assets.maps, update)
  session = current
  loading = window.setTimeout(() => fail('LOAD_TIMEOUT', true), 120000)
  current.connect(address, '', [], {
    invitation: { gameId, roomId, ticket, focus, parentOrigin: origin },
  })
}
window.addEventListener(
  'message',
  (event) => {
    if (event.origin !== origin || event.source !== parent || parent === window) return
    const msg = event.data
    if (!msg || msg.version !== 1 || msg.instanceId !== instanceId) return
    switch (msg.type) {
      case 'init':
        void join(msg).catch(() => fail('RESOURCE_UNAVAILABLE'))
        break
      case 'focus':
        if (!ended && game?.online?.grant.choices.includes(msg.player)) game.online.focus(msg.player)
        else send('error', { code: 'FORBIDDEN_SEAT', retryable: false })
        break
      case 'dispose':
        dispose()
        break
    }
  },
  options,
)
window.addEventListener('pagehide', dispose, options)
window.addEventListener('spectator-render-failed', () => fail('RENDER_FAILED'), options)
void resources.then(
  () => send('ready'),
  () => fail('RESOURCE_UNAVAILABLE'),
)
