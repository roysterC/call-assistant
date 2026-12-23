/**
 * Whose turn it is to write to Google.
 *
 * A Google booking holds a database connection for as long as Google takes to
 * answer (diary.ts), and the app has ten for every salon it serves. So one
 * salon's wait their turn here, holding nothing, and only a few salons' go at
 * once: however slow Google is, there are connections left for everyone else.
 *
 * This only keeps the line short. That two bookings never get one chair is
 * the stylist's lock's job, which holds across processes as well.
 */

/** Salons writing to Google at the same time, in one process. Well under the database's ten connections. */
const AT_ONCE = 4;

/** How long somebody waits for a turn before being told it cannot be done now. */
export const MAX_WAIT_MS = 30_000;

/** When a turn is taken to be over whatever it is doing: past this its transaction has been ended (GOOGLE_TRANSACTION). */
export const MAX_TURN_MS = 60_000;

/** Nobody's turn came in time: nothing was done. */
export class NoTurn extends Error {
  constructor() {
    super("The calendar is taking too long to answer.");
  }
}

interface Waiting {
  salon: string;
  start: () => void;
}

/** One line for the whole process: Next can load a module more than once, for different routes. */
const line = ((globalThis as { __googleTurns?: { busy: Set<string>; waiting: Waiting[] } }).__googleTurns ??= {
  busy: new Set(),
  waiting: [],
});

/** Start whoever is first in line and can go: their salon is not writing, and there is room. */
function next(): void {
  while (line.busy.size < AT_ONCE) {
    const i = line.waiting.findIndex((w) => !line.busy.has(w.salon));
    if (i < 0) return;
    const [w] = line.waiting.splice(i, 1);
    line.busy.add(w.salon);
    w.start();
  }
}

function turnFor(salon: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const w: Waiting = {
      salon,
      start: () => {
        clearTimeout(gaveUp);
        resolve();
      },
    };
    const gaveUp = setTimeout(() => {
      line.waiting.splice(line.waiting.indexOf(w), 1);
      reject(new NoTurn());
    }, MAX_WAIT_MS);
    line.waiting.push(w);
    next();
  });
}

/** Do `work` when it is this salon's turn. Throws NoTurn, having done nothing, if that takes too long. */
export async function inTurn<T>(salon: string, work: () => Promise<T>): Promise<T> {
  await turnFor(salon);
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    clearTimeout(limit);
    line.busy.delete(salon);
    next();
  };
  const limit = setTimeout(end, MAX_TURN_MS);
  try {
    return await work();
  } finally {
    end();
  }
}
