export type Edge = 'a' | 'b';
export interface BorderSection {
  start: number;
  end: number;
  title: string;
  own: boolean;
}

export interface Border {
  edge: Edge;
  time: number;
  text: string;
  own: boolean;
}

export function bordersFor(rows: BorderSection[], edge: Edge, min: number, max: number): Border[] {
  return rows
    .map(({ start, end, title, own }) => ({
      edge,
      own,
      time: edge === 'a' ? start : end,
      text: title + (edge === 'a' ? ' starts' : ' ends'),
    }))
    .filter(({ time }) => time >= min && time <= max)
    .sort((a, b) => Number(a.own) - Number(b.own));
}

/** Both edges compete in screen space when the loop moves as a unit. */
export function catchBorder(points: Record<Edge, number>, scale: number, borders: Border[], held?: Border) {
  let best: Border | undefined;
  let nearest = Infinity;
  for (const border of borders) {
    const distance = Math.abs(points[border.edge] - border.time) * scale;
    const isHeld = border.edge === held?.edge && border.time === held.time && border.own === held.own;
    const limit = isHeld ? 16 : 12;
    if (distance > limit + 1e-9) continue;
    if (distance < nearest - 1e-9 || (Math.abs(distance - nearest) < 1e-9 && best?.own && !border.own)) {
      best = border;
      nearest = distance;
    }
  }
  return best;
}
