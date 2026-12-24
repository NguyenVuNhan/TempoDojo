import { scoreLayout } from './score-layout';

describe('scoreLayout', () => {
  it('draws the notes large on a phone, upright or on its side, and larger on a tablet further away', () => {
    expect(scoreLayout(390, 560).scale).toBe(1.4);
    expect(scoreLayout(844, 250).scale).toBe(1.4);
    expect(scoreLayout(1100, 600).scale).toBe(1.6);
  });

  it('lets the width decide how many bars fit', () => {
    expect(scoreLayout(390, 560).barsPerRow).toBe(-1);
    expect(scoreLayout(1100, 600).barsPerRow).toBe(-1);
  });
});
