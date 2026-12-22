import type { IncomingMessage, ServerResponse } from 'node:http'

export interface WebHandlerOptions {
  /** Enable editor and import routes in a trusted local host. Defaults to false. */
  allowEditing?: boolean
  /** Serve the game at / as well as /battle. Defaults to true. */
  rootPage?: boolean
}
export function createWebHandler(
  options?: WebHandlerOptions,
): (req: IncomingMessage, res: ServerResponse, next?: () => void) => void
