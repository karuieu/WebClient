const LONGEST_HOLD_MS = 16;

/** Gives a long job a function to call between its steps, so the page can still paint and answer clicks. */
export function breather(): () => Promise<void> {
  let heldSince = performance.now();
  return async () => {
    if (performance.now() - heldSince < LONGEST_HOLD_MS) return;
    await new Promise<void>((resolve) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        resolve();
      };
      port2.postMessage(null);
    });
    heldSince = performance.now();
  };
}
