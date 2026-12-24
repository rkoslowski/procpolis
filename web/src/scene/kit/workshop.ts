import { pack, type Order, type Parcel } from './numbered';
import address from './worker?worker&url';

/** So many models are on order at most. The camera moves on, so a longer list would hold what nobody needs any more. */
const MOST_ORDERED = 8;

/** Names a model at one level of detail. */
export const keyOf = ({ model, detailed }: Order): string =>
  `${String(model)}${detailed ? 'd' : 's'}`;

/** The part of a Worker that is needed here. */
export type Builder = Pick<Worker, 'postMessage' | 'addEventListener'>;

/** The part of Trusted Types that is needed here. TypeScript doesn't know them. */
interface TrustedTypes {
  createPolicy(
    name: string,
    rules: { createScriptURL: () => string },
  ): {
    createScriptURL(url: string): string;
  };
}

/**
 * The server forbids starting scripts by their address, unless its security policy allows a Trusted Types policy
 * with this name (ADR 0038). Ours knows one address only, whatever it is asked for.
 */
function startWorker(): Builder {
  const { trustedTypes } = globalThis as { trustedTypes?: TrustedTypes };
  const policy = trustedTypes?.createPolicy('procpolis-worker', { createScriptURL: () => address });
  return new Worker(policy?.createScriptURL('') ?? address, { type: 'module' });
}

/** Without a worker, models are built for so long at once. */
const BUILD_MS = 5;

/**
 * Has models built in the background (ADR 0038). A large house takes 25 to 50 ms, which is more than a picture
 * may take. If the browser refuses the worker, they are built here, a few at a time.
 */
export class Workshop {
  private readonly ordered = new Map<string, Order>();
  private finished: Parcel[] = [];
  private builder: Builder | null = null;
  private buildUntil = Infinity;

  constructor(start: () => Builder = startWorker) {
    try {
      this.builder = start();
    } catch {
      this.refuse();
      return;
    }
    this.builder.addEventListener('message', (event) => {
      const parcel = (event as MessageEvent<Parcel>).data;
      this.ordered.delete(keyOf(parcel));
      this.finished.push(parcel);
    });
    this.builder.addEventListener('error', () => {
      this.refuse();
    });
  }

  private refuse(): void {
    console.warn('Houses are built without a worker, so the picture may stutter.');
    this.builder = null;
    this.ordered.clear();
  }

  /** Whether something is finished that nobody took yet. */
  get hasNews(): boolean {
    return this.finished.length > 0;
  }

  /** Orders a model, unless it is on order already or the list is full. */
  order(order: Order): void {
    const key = keyOf(order);
    if (this.builder === null) {
      if (performance.now() < this.buildUntil) {
        this.finished.push(pack(order));
      }
    } else if (this.ordered.size < MOST_ORDERED && !this.ordered.has(key)) {
      this.ordered.set(key, order);
      this.builder.postMessage(order);
    }
  }

  /** What was finished since the last time. */
  take(): Parcel[] {
    const { finished } = this;
    this.finished = [];
    this.buildUntil = performance.now() + BUILD_MS;
    return finished;
  }
}
