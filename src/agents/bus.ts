export interface Message {
  channel: string;
  sender: string;
  payload: Record<string, unknown>;
  timestamp: number;
}

export type MessageHandler = (msg: Message) => void;

export class MessageBus {
  private handlers = new Map<string, Set<MessageHandler>>();

  publish(channel: string, sender: string, payload: Record<string, unknown>): void {
    const set = this.handlers.get(channel);
    if (!set) return;
    const message: Message = {
      channel,
      sender,
      payload,
      timestamp: Date.now(),
    };
    for (const handler of set) {
      try {
        handler(message);
      } catch {
        // A subscriber throwing must not break other subscribers on the same channel.
      }
    }
  }

  subscribe(channel: string, handler: MessageHandler): () => void {
    let set = this.handlers.get(channel);
    if (!set) {
      set = new Set();
      this.handlers.set(channel, set);
    }
    set.add(handler);

    return () => {
      set.delete(handler);
      if (set.size === 0) {
        this.handlers.delete(channel);
      }
    };
  }

  unsubscribe(channel: string, handler: MessageHandler): void {
    const set = this.handlers.get(channel);
    if (!set) return;
    set.delete(handler);
    if (set.size === 0) {
      this.handlers.delete(channel);
    }
  }
}
