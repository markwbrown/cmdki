import { EventEmitter } from 'node:events';
import type { CoreEventName, CoreEvents } from './types.js';

/**
 * Typed in-process pub/sub decoupling the engines (architecture §2).
 * Single-user local process — no external broker.
 */
export class EventBus {
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(50);
  }

  emit<E extends CoreEventName>(event: E, payload: CoreEvents[E]): void {
    this.emitter.emit(event, payload);
    this.emitter.emit('*', { event, payload });
  }

  on<E extends CoreEventName>(event: E, listener: (payload: CoreEvents[E]) => void): () => void {
    this.emitter.on(event, listener);
    return () => this.emitter.off(event, listener);
  }

  /** Subscribe to every event — used by the SSE bridge. */
  onAny(listener: (envelope: { event: CoreEventName; payload: unknown }) => void): () => void {
    this.emitter.on('*', listener);
    return () => this.emitter.off('*', listener);
  }
}
