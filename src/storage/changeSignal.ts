// Tells the app's other open tabs that a stored value changed, so they can read it again. Values in
// IndexedDB raise no "storage" event, so this uses a BroadcastChannel; only the key's name is sent.

export interface ChangeSignal {
  announce(key: string): void;
  close(): void;
}

export function createChangeSignal(
  name: string,
  onChange: (key: string) => void,
  open: (name: string) => BroadcastChannel = (n) => new BroadcastChannel(n)
): ChangeSignal {
  let channel: BroadcastChannel | null = null;
  try {
    channel = open(name);
    channel.onmessage = (e: MessageEvent) => {
      const data = e.data as { changed?: unknown } | null;
      if (data && typeof data === 'object' && typeof data.changed === 'string') onChange(data.changed);
    };
  } catch {
    channel = null;
  }
  return {
    announce(key) {
      try {
        channel?.postMessage({ changed: key });
      } catch {
        // the other tabs pick the value up when they next load
      }
    },
    close() {
      channel?.close();
      channel = null;
    }
  };
}
