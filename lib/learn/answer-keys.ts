/**
 * End-of-course quiz answers (0-based option indexes), one array per course
 * in question order. Server-only in the app: imported by the demo grader and
 * by scripts/build-learn-seed.mts, which writes them into quiz_keys. Never
 * import this from a Client Component.
 */
export const QUIZ_KEYS: Record<string, readonly number[]> = {
  "climate-foundations": [1, 0, 1, 1, 0],
  "energy-switch": [1, 2, 1, 0, 0],
  "water-wise": [1, 1, 0, 2, 0],
  "waste-circularity": [1, 1, 1, 0, 2],
  "food-systems": [0, 0, 1, 0, 1],
  "biodiversity-now": [1, 1, 2, 0, 1],
  "sustainable-living": [0, 1, 0, 1, 0],
  "green-finance": [1, 1, 2, 0, 0],
  "grid-futures": [1, 2, 0, 1, 1],
  "circular-cities": [1, 2, 1, 0, 1],
  "regenerative-food": [1, 2, 0, 1, 2],
  "climate-literacy-depth": [0, 1, 0, 0, 1],
  "sustainable-habits": [0, 0, 0, 0, 1],
  "home-energy-efficiency": [0, 0, 0, 0, 1],
  "urban-biodiversity": [0, 0, 0, 0, 0],
};
