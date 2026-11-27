/** Returns a function that runs at most `max` async tasks at once, queueing the rest in order. */
export function createLimiter(max: number) {
  let active = 0;
  const queue: Array<() => void> = [];

  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active < max) active++;
    else await new Promise<void>((resolve) => queue.push(resolve));
    try {
      return await task();
    } finally {
      // Hand the slot straight to the next waiter so nothing can jump the queue.
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  };
}
