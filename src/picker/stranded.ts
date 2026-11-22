// The seats a selection would leave alone: a hint for the buyer, and never a
// rule. A single free seat between two that are gone is hard to sell.

/**
 * The free seats of a row that a selection strands: each seat that is neither
 * selected nor unavailable, and whose two neighbours are each selected,
 * unavailable, or the end of the row, with at least one of them selected. A
 * gap between two seats that others took is not the buyer's doing, and is
 * not reported.
 *
 * `row` is the ids of the row's seats in their order. A seat that is in both
 * sets counts as selected: a buyer's own seats are taken in every document.
 * The answer is in the order of the row, and nothing handed in is changed.
 */
export function strandedSeats(row: readonly string[], unavailable: ReadonlySet<string>, selected: ReadonlySet<string>): string[] {
  const stranded: string[] = [];
  for (let index = 0; index < row.length; index += 1) {
    const seat = row[index];
    if (seat === undefined || selected.has(seat) || unavailable.has(seat)) continue;
    const before = row[index - 1];
    const after = row[index + 1];
    // A side is shut when nobody can sit there: the row ends, or the seat is selected or gone.
    const shut = (neighbour: string | undefined): boolean => neighbour === undefined || selected.has(neighbour) || unavailable.has(neighbour);
    const chosen = (neighbour: string | undefined): boolean => neighbour !== undefined && selected.has(neighbour);
    if (shut(before) && shut(after) && (chosen(before) || chosen(after))) stranded.push(seat);
  }
  return stranded;
}
