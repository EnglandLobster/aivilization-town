/**
 * A small dense simplex for `maximize c·x subject to A·x <= b, x >= 0` with `b >= 0`.
 *
 * The audit uses it to find the most profitable joint production flow (`definitionAuditV2.ts`):
 * every recipe's activation level, import and export is one variable, so a session that produces
 * several goods at once is counted once, with all of its inputs and outputs together. With
 * `b >= 0` the origin is feasible and no phase one is needed. Bland's rule picks the entering and
 * leaving variables, which rules out cycling on the degenerate rows a flow balance produces; the
 * result is a deterministic function of the input order.
 *
 * Pure arithmetic: no clock, no randomness, no I/O.
 */

export type LinearProgram = {
  /** Objective coefficients, one per variable. */
  readonly objective: readonly number[];
  /** Constraint rows `row · x <= bound`, each as long as `objective`. */
  readonly rows: readonly (readonly number[])[];
  /** Non-negative right-hand sides, one per row. */
  readonly bounds: readonly number[];
};

export type LinearProgramResult =
  | { readonly status: 'optimal'; readonly value: number; readonly solution: readonly number[] }
  | { readonly status: 'unbounded' }
  | { readonly status: 'iteration-limit' };

const PIVOT_EPSILON = 1e-9;

/** Solve the program; throws only on a malformed shape. */
export function solveLinearProgram(
  program: LinearProgram,
  maxIterations = 10_000,
): LinearProgramResult {
  const n = program.objective.length;
  const m = program.rows.length;
  if (program.bounds.length !== m) throw new Error('invalid-linear-program:bounds');
  for (const row of program.rows)
    if (row.length !== n) throw new Error('invalid-linear-program:row-width');
  for (const bound of program.bounds)
    if (!Number.isFinite(bound) || bound < 0) throw new Error('invalid-linear-program:bound');
  for (const value of [...program.objective, ...program.rows.flat()])
    if (!Number.isFinite(value)) throw new Error('invalid-linear-program:coefficient');

  // Tableau columns: n structural variables, m slacks, then the right-hand side.
  const width = n + m + 1;
  const tableau: number[][] = program.rows.map((row, index) => {
    const line = new Array<number>(width).fill(0);
    for (let column = 0; column < n; column += 1) line[column] = row[column]!;
    line[n + index] = 1;
    line[width - 1] = program.bounds[index]!;
    return line;
  });
  // Reduced costs: maximizing c·x, so the objective row starts at -c.
  const cost = new Array<number>(width).fill(0);
  for (let column = 0; column < n; column += 1) cost[column] = -program.objective[column]!;
  const basis = Array.from({ length: m }, (_, index) => n + index);

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    let entering = -1;
    for (let column = 0; column < width - 1; column += 1)
      if (cost[column]! < -PIVOT_EPSILON) {
        entering = column;
        break;
      }
    if (entering < 0) {
      const solution = new Array<number>(n).fill(0);
      basis.forEach((variable, row) => {
        if (variable < n) solution[variable] = tableau[row]![width - 1]!;
      });
      return { status: 'optimal', value: cost[width - 1]!, solution };
    }
    let leaving = -1;
    let bestRatio = Number.POSITIVE_INFINITY;
    for (let row = 0; row < m; row += 1) {
      const coefficient = tableau[row]![entering]!;
      if (coefficient <= PIVOT_EPSILON) continue;
      const ratio = tableau[row]![width - 1]! / coefficient;
      if (
        ratio < bestRatio - PIVOT_EPSILON ||
        (Math.abs(ratio - bestRatio) <= PIVOT_EPSILON && basis[row]! < basis[leaving]!)
      ) {
        bestRatio = ratio;
        leaving = row;
      }
    }
    if (leaving < 0) return { status: 'unbounded' };
    const pivotRow = tableau[leaving]!;
    const pivot = pivotRow[entering]!;
    for (let column = 0; column < width; column += 1) pivotRow[column] = pivotRow[column]! / pivot;
    for (let row = 0; row < m; row += 1) {
      if (row === leaving) continue;
      const line = tableau[row]!;
      const factor = line[entering]!;
      if (factor === 0) continue;
      for (let column = 0; column < width; column += 1)
        line[column] = line[column]! - factor * pivotRow[column]!;
    }
    const factor = cost[entering]!;
    for (let column = 0; column < width; column += 1)
      cost[column] = cost[column]! - factor * pivotRow[column]!;
    basis[leaving] = entering;
  }
  return { status: 'iteration-limit' };
}
