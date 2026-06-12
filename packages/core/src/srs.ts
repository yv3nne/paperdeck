import type { SrsState } from './types.js';

/**
 * SM-2 (Anki-style) spaced-repetition scheduler shared by flashcards and
 * quiz questions. Quality grades: 0 = blackout … 5 = perfect recall.
 */

export function freshSrs(now = new Date()): SrsState {
  return {
    ease: 2.5,
    intervalDays: 0,
    reps: 0,
    lapses: 0,
    due: now.toISOString(),
  };
}

export function review(state: SrsState, quality: 0 | 1 | 2 | 3 | 4 | 5, now = new Date()): SrsState {
  let { ease, intervalDays, reps, lapses } = state;

  if (quality < 3) {
    reps = 0;
    lapses += 1;
    intervalDays = 0; // relearn today
  } else {
    reps += 1;
    if (reps === 1) intervalDays = 1;
    else if (reps === 2) intervalDays = 6;
    else intervalDays = Math.round(intervalDays * ease);
  }

  ease = Math.max(1.3, ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));

  const due = new Date(now);
  due.setDate(due.getDate() + intervalDays);
  return { ease, intervalDays, reps, lapses, due: due.toISOString() };
}

export function isDue(state: SrsState, now = new Date()): boolean {
  return new Date(state.due) <= now;
}

/**
 * Rank questions for the next session: due first, then by retrieval
 * capability (low historical accuracy and low ease float to the top).
 */
export function retrievalRank<T extends { srs: SrsState; stats?: { asked: number; correct: number } }>(
  items: T[],
  now = new Date(),
): T[] {
  const score = (q: T) => {
    const acc = q.stats && q.stats.asked > 0 ? q.stats.correct / q.stats.asked : 0.5;
    const dueBoost = isDue(q.srs, now) ? -10 : 0;
    return dueBoost + acc * 2 + (q.srs.ease - 1.3);
  };
  return [...items].sort((a, b) => score(a) - score(b));
}
