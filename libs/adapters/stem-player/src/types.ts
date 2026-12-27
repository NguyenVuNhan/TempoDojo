export const PARTS = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'] as const;
export type Part = (typeof PARTS)[number];

export const SAMPLE_RATE = 44100;
/** Frames in one stored piece of a part (5 seconds). */
export const PIECE_FRAMES = 220500;

/** Times are in seconds. */
export type Beat = { t: number; down: boolean };
/** Includes `a`, excludes `b`. Seconds. */
export type Range = { a: number; b: number };

/** What the server says about a song that no longer exists. */
export const DELETED = 'This song was deleted.';
