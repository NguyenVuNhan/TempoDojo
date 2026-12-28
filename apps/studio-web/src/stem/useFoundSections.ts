import type { FoundSections, SectionChange } from '@tempodojo/core-songlab';

export interface FoundTools {
  found: FoundSections | null;
  change(step: Pick<SectionChange, 'op' | 'before' | 'after'>): void;
  undo(): void;
  right(): void;
  /** Asks STEM again if it was still waiting, at most every 30 s. */
  look(): void;
}
