import { boot, failure, frame } from './launcher.js'

async function run() {
  const shell = await boot()
  const query = new URLSearchParams(location.search)
  if (query.has('review')) {
    const setup = shell.lobby?.get()
    if (setup) await shell.review(setup, query.get('review')!)
    else shell.lobby?.open()
    return
  }
  if (!query.has('show') && (query.has('auto') || query.has('start'))) {
    const requested = shell.lobby?.get()
    if (requested) await shell.launch(requested)
    else shell.lobby?.open()
  }
  requestAnimationFrame(frame)
}
void run().catch(failure)
