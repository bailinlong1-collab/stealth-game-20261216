// Moonlit Courier — level data.
// Maps are 32 x 18 tiles of 40px. Legend:
//   # wall        C crate (solid cover)   B hedge (hide inside)
//   . floor       S shadowed floor        L lamp-lit floor
//   P courier     X moon gate (exit)      * parcel (objective)
//   K brass key   D locked door           G guard post (patrol below)
//   c watch-crystal (rotating camera cone, angle/sweep below)

export const TILE = 40;
export const COLS = 32;
export const ROWS = 18;

export const LEVELS = [
  {
    name: 'I · The Lantern Yard',
    brief: 'Steal the parcel from the yard office, then slip out the moon gate.',
    tip: 'Stay out of the yellow cones. Hold Shift to sneak — slower, but far harder to spot.',
    map: [
      '################################',
      '#P.....#......L......#.....*...#',
      '#......#.............#.........X',
      '#..BB..#..C......C...#..C......X',
      '#..BB..###.#####.#####.........X',
      '#......#...............C...C...#',
      '###.####....L......L...........#',
      '#..........C......C....####.####',
      '#..C...........................#',
      '#......####.########.####......#',
      '#..L...#................#..L...#',
      '#......#...C......C.....#......#',
      '#..BB..#................#..BB..#',
      '#..BB..#####.######.#####..BB..#',
      '#..............................#',
      '#....C.....L......L......C.....#',
      '#..............................#',
      '################################',
    ],
    guards: [
      { patrol: [[10, 2], [20, 2], [20, 5], [10, 5]], speed: 1.0 },
      { patrol: [[26, 8], [5, 8]], speed: 0.95 },
      { patrol: [[8, 15], [22, 15], [22, 11], [8, 11]], speed: 1.05 },
    ],
    cameras: [],
    pebbles: 4, smoke: 1,
  },
  {
    name: 'II · Warehouse of Quiet Things',
    brief: 'The parcel is locked in the vault. Lift the brass key first.',
    tip: 'Watch-crystals sweep on a timer. A thrown pebble pulls curious guards away.',
    map: [
      '################################',
      '#P....#.......#......L....#....#',
      '#.....#..C....#...........#.*..X',
      '#.BB..#.......###.#####...#....X',
      '#.BB..###.###.....#...#...D....X',
      '#.........#...C...#...#...#....#',
      '#..C......#.......#...#####.####',
      '#####.#####...c.......c....#####',
      '#..........................C...#',
      '#..L....C......C......C........#',
      '#......#####.########.#####....#',
      '#..BB..#......K.......#....BB..#',
      '#..BB..#..C.......C...#....BB..#',
      '#......#..............#........#',
      '###.########.######.########.###',
      '#........L..........L..........#',
      '#....C....................C....#',
      '################################',
    ],
    guards: [
      { patrol: [[10, 2], [10, 5], [13, 5], [13, 2]], speed: 1.0 },
      { patrol: [[18, 8], [28, 8], [28, 13], [18, 13]], speed: 1.05 },
      { patrol: [[4, 15], [27, 15]], speed: 1.1 },
      { patrol: [[12, 11], [20, 11], [20, 13], [12, 13]], speed: 0.95 },
      { patrol: [[24, 2], [24, 5]], speed: 1.0 },
    ],
    cameras: [
      { x: 14, y: 7, base: Math.PI / 2, sweep: 0.9, period: 5.2 },
      { x: 22, y: 7, base: Math.PI / 2, sweep: 0.9, period: 6.4 },
    ],
    pebbles: 5, smoke: 2,
  },
  {
    name: 'III · The Moon Gate',
    brief: 'One last parcel, under every lantern in the district. Vanish clean.',
    tip: 'Smoke breaks line of sight for a few breaths. Save it for the gate.',
    map: [
      '################################',
      '#P....#....L......#.....L...#*.X',
      '#.....#...........#.........#..X',
      '#.BB..#..C....C...#..C......D..X',
      '#.BB..#####.#######....C....#..X',
      '#..........#......#.........#..#',
      '#..C...L...#..K...#....L....####',
      '####.#######......#####.#####..#',
      '#......c.......c.......c.......#',
      '#..............................#',
      '#..L...C....C......C....C...L..#',
      '#......####.##########.####....#',
      '#.BB...#................#..BB..#',
      '#.BB...#...C......C.....#..BB..#',
      '#......#####.######.#####......#',
      '#....L..........L..........L...#',
      '#..C........................C..#',
      '################################',
    ],
    guards: [
      { patrol: [[9, 2], [16, 2], [16, 5], [9, 5]], speed: 1.1 },
      { patrol: [[20, 2], [26, 2], [26, 6], [20, 6]], speed: 1.05 },
      { patrol: [[5, 9], [26, 9]], speed: 1.15 },
      { patrol: [[10, 15], [22, 15], [22, 12], [10, 12]], speed: 1.1 },
      { patrol: [[3, 15], [3, 10]], speed: 1.0 },
      { patrol: [[28, 15], [28, 10]], speed: 1.0 },
      { patrol: [[13, 6], [13, 3]], speed: 0.95 },
    ],
    cameras: [
      { x: 7, y: 8, base: Math.PI / 2, sweep: 1.0, period: 4.6 },
      { x: 15, y: 8, base: Math.PI / 2, sweep: 1.0, period: 5.8 },
      { x: 23, y: 8, base: Math.PI / 2, sweep: 1.0, period: 5.0 },
    ],
    pebbles: 6, smoke: 3,
  },
];
