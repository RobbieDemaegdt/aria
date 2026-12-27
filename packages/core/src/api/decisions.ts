/**
 * Who answered what (D102): the same card is on the PC and on every device, so two of you can answer it at once. The second one
 * learns who was first, in place of an error about a card that stopped waiting.
 */
import type { Asker } from "./actions.ts";

const KEPT = 500;
const place = (asker: Asker | undefined) => asker?.device ?? "the PC";

export class Decisions {
  private readonly first = new Map<string, string>();

  /** Does it; when that fails because another place was first, says so. `once`: it can only ever be answered once. */
  async run<Result>(id: string, once: boolean, asker: Asker | undefined, act: () => Result | Promise<Result>): Promise<Result> {
    const mine = place(asker);
    const first = this.first.get(id);
    if (first === undefined) this.note(id, mine);
    try {
      const result = await act();
      this.note(id, mine);
      return result;
    } catch (error) {
      if (first === undefined) {
        this.first.delete(id);
        throw error;
      }
      if (first === mine) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(once ? `This was answered on ${first} already.` : `${message} (${first} answered it already.)`, { cause: error });
    }
  }

  private note(id: string, where: string): void {
    this.first.delete(id);
    this.first.set(id, where);
    for (const old of this.first.keys()) {
      if (this.first.size <= KEPT) break;
      this.first.delete(old);
    }
  }
}
