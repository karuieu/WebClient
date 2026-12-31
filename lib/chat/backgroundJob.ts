import { onSessionCleared } from "@/lib/account/session";

export type JobState<P> =
  | { status: "idle" }
  | { status: "running"; progress: P; stopping: boolean }
  | { status: "done" | "stopped"; progress: P }
  | { status: "failed"; progress: P; message: string };

export type BackgroundJob<P> = {
  state: () => JobState<P>;
  subscribe: (listener: () => void) => () => void;
  start: (progress: P, run: (signal: AbortSignal, report: (progress: P) => void) => Promise<void>) => Promise<void>;
  stop: () => void;
};

/** Work that goes on when its screen closes. Signing out ends it. */
export function backgroundJob<P>(): BackgroundJob<P> {
  let state: JobState<P> = { status: "idle" };
  let running: AbortController | null = null;
  const listeners = new Set<() => void>();
  const show = (next: JobState<P>): void => {
    state = next;
    listeners.forEach((listener) => listener());
  };

  onSessionCleared(() => {
    running?.abort();
    running = null;
    show({ status: "idle" });
  });

  return {
    state: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: async (first, run) => {
      if (running) return;
      const own = new AbortController();
      running = own;
      let progress = first;
      show({ status: "running", progress, stopping: false });
      let end: JobState<P>;
      try {
        await run(own.signal, (next) => {
          progress = next;
          if (running === own) show({ status: "running", progress, stopping: own.signal.aborted });
        });
        end = { status: own.signal.aborted ? "stopped" : "done", progress };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Something went wrong. Please try again.";
        end = own.signal.aborted ? { status: "stopped", progress } : { status: "failed", progress, message };
      }
      if (running !== own) return;
      running = null;
      show(end);
    },
    stop: () => {
      if (!running || state.status !== "running") return;
      running.abort();
      show({ ...state, stopping: true });
    },
  };
}
