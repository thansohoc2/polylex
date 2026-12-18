export const CEFR_LEVELS: readonly string[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

/**
 * Lowest level a new path's words may have: the learner's current level, but
 * never more than one step below the target.
 */
export function getMinimumPathCefrLevel(currentCefrLevel: string, targetCefrLevel: string): string {
  const targetIndex = CEFR_LEVELS.indexOf(targetCefrLevel);
  const currentIndex = Math.max(0, CEFR_LEVELS.indexOf(currentCefrLevel));
  const minimumIndex = Math.min(targetIndex, Math.max(currentIndex, targetIndex - 1));
  return CEFR_LEVELS[minimumIndex];
}
