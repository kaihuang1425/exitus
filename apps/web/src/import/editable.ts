/**
 * Buildings loaded from a file that Your plan can't open for editing without changing them (furniture, windows, or a
 * door no drawn line makes): they run, and the simulator doesn't offer "Edit plan" for them. Kept apart from the
 * editor's own code so the top bar can ask without loading it.
 */
const locked = new WeakSet<object>();

export function lockPlan(model: object): void {
  locked.add(model);
}

export function canEditPlan(model: object | null): boolean {
  return !!model && !locked.has(model);
}
