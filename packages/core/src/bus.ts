import { Context, Service, EventEmitter, type Parameters as EventArgs } from 'cordis'
import type { Signals, Logger } from '@pulse/sdk'

/** Listeners registered on a Service are owned by the consuming Cordis fiber. */
export class PulseBus extends Service {
  private events: EventEmitter<Signals>
  constructor(
    ctx: Context,
    private report: Logger,
  ) {
    super(ctx, 'bus')
    this.events = new EventEmitter<Signals>(ctx)
  }
  on<K extends keyof Signals>(name: K, listener: Signals[K]) {
    this.events.on(name, listener)
  }
  emit<K extends keyof Signals>(name: K, ...args: EventArgs<Signals[K]>) {
    try {
      this.events.emit(name, ...args)
    } catch (error) {
      this.report('error', 'listener.failed', { eventName: name, error })
    }
  }
}
