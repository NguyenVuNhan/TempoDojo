import { scoreLayout } from './score-layout';

describe('scoreLayout', () => {
  it('never shrinks the notes on a phone, upright or on its side', () => {
    const tablet = scoreLayout(1100, 600).scale ?? 0;
    expect(scoreLayout(390, 560).scale).toBeGreaterThanOrEqual(tablet);
    expect(scoreLayout(844, 250).scale).toBeGreaterThanOrEqual(tablet);
  });

  it('lets the width decide how many bars fit', () => {
    expect(scoreLayout(390, 560).barsPerRow).toBe(-1);
    expect(scoreLayout(1100, 600).barsPerRow).toBe(-1);
  });
});
