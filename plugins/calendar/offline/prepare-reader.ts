let pending: Promise<void> | undefined;

async function requestConfirmation(port: MessagePort, deadline: AbortSignal) {
  await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
  deadline.throwIfAborted();
  const { active } = await navigator.serviceWorker.ready;
  deadline.throwIfAborted();
  if (!active) throw new Error('Offline reader unavailable');
  active.postMessage('prepare-offline-calendar', [port]);
}

async function verifyReader() {
  const channel = new MessageChannel();
  const deadline = new AbortController();
  const timer = window.setTimeout(() => deadline.abort(), 15_000);
  try {
    await new Promise<void>((resolve, reject) => {
      deadline.signal.onabort = () => reject(deadline.signal.reason);
      channel.port1.onmessage = ({ data }) => {
        if (data === true) resolve();
        else reject(new Error('Offline reader unavailable'));
      };
      void requestConfirmation(channel.port2, deadline.signal).catch(reject);
    });
  } finally {
    window.clearTimeout(timer);
    deadline.signal.onabort = null;
    channel.port1.close();
    channel.port2.close();
  }
}

export function prepareOfflineReader() {
  // Overlapping workspace reads can share this check. Later saves verify the cached reader again.
  pending ??= verifyReader().finally(() => {
    pending = undefined;
  });
  return pending;
}
