import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';

/*
 * Makes sure a ticket's picture is drawn and stored before WhatsApp is asked to send it.
 *
 * Meta downloads a template's header image itself, after Erixon has accepted the message. When our
 * image route failed that one download (503), the message failed on Meta's side while we had already
 * counted it as sent, and the buyer was a ticket short. Fetching the picture first (which draws and
 * stores it) means Meta's download only reads the stored picture.
 *
 * The fetch goes through the Worker's binding to itself, so the drawing runs as a request of its own
 * and never inside the one sending tickets.
 */

const TRIES = 3;
const TIMEOUT_MS = 20000;

type Fetcher = { fetch: (input: string, init?: RequestInit) => Promise<Response> };

function selfFetcher(): Fetcher | null {
  try {
    return (getCloudflareContext().env as { WORKER_SELF_REFERENCE?: Fetcher }).WORKER_SELF_REFERENCE ?? null;
  } catch {
    // Not on Cloudflare (next dev, scripts, tests).
    return null;
  }
}

/** True once the picture at `url` answers as an image. Never throws. */
export async function prepareTicketImage(url: string): Promise<boolean> {
  const self = selfFetcher();
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    try {
      const init = { signal: AbortSignal.timeout(TIMEOUT_MS) };
      const res = self ? await self.fetch(url, init) : await fetch(url, init);
      const body = await res.arrayBuffer();
      if (res.ok && (res.headers.get('content-type') ?? '').startsWith('image/') && body.byteLength > 0) return true;
      console.error('[ticket-image] not ready', { attempt, status: res.status });
    } catch (error) {
      console.error('[ticket-image] not ready', { attempt, message: (error as Error)?.message });
    }
    if (attempt < TRIES) await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
  }
  return false;
}
