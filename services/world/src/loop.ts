type Options = {
  run: () => Promise<void>;
  /** Time from the start of one run to the start of the next. */
  delayMs: () => number;
  onError: (error: unknown) => void;
};

/** Repeats a job, never two at once, and carries on after failures. The first run starts at once. */
export function createLoop({ run, delayMs, onError }: Options) {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  let current: Promise<void> = Promise.resolve();

  function cycle() {
    const started = Date.now();
    current = run()
      .catch(onError)
      .then(() => {
        if (!stopped) timer = setTimeout(cycle, Math.max(0, delayMs() - (Date.now() - started)));
      });
  }
  cycle();

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await current;
    },
  };
}
