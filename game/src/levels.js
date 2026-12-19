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
      { patrol: [[11, 2], [19, 2], [16, 2], [16, 5], [10, 5], [20, 5], [16, 5], [16, 2]], speed: 1.0 },
      { patrol: [[26, 8], [5, 8]], speed: 0.95 },
      { patrol: [[8, 15], [22, 15], [19, 15], [19, 12], [12, 12], [12, 15]], speed: 1.05 },
    ],
    cameras: [],
    rugRow: 8,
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
      { patrol: [[10, 2], [13, 2], [13, 6], [16, 6], [16, 4], [13, 4], [13, 6], [11, 6], [11, 5], [13, 5], [13, 3], [10, 3]], speed: 1.0 },
      { patrol: [[18, 8], [26, 8], [26, 9], [29, 9], [29, 13], [24, 13], [29, 13], [29, 9], [26, 9], [26, 8]], speed: 1.05 },
      { patrol: [[4, 15], [27, 15]], speed: 1.1 },
      { patrol: [[12, 11], [20, 11], [20, 13], [12, 13]], speed: 0.95 },
      { patrol: [[24, 2], [24, 5]], speed: 1.0 },
    ],
    cameras: [
      { x: 14, y: 7, base: Math.PI / 2, sweep: 0.9, period: 5.2 },
      { x: 22, y: 7, base: Math.PI / 2, sweep: 0.9, period: 6.4 },
    ],
    rugRow: 8,
    pebbles: 5, smoke: 2,
  },
  {
    name: 'III · The Moon Gate',
    brief: 'Steal the vault parcel, then escape to the south-east moon gate.',
    tip: 'Once the parcel moves, a crimson Sentinel shifts to the east lane — pebbles cannot move him, so use smoke or the hedges.',
    // The gate moved to the south-east corner: parcel-to-gate used to be a
    // two-cell stroll. Now the lit east lane is short but watched after the
    // theft, and the hedge detour through the courtyard is the quiet way.
    map: [
      '################################',
      '#P....#....L......#.....L...#*.#',
      '#.....#...........#.........#..#',
      '#.BB..#..C....C...#..C......D..#',
      '#.BB..######.######....C....#..#',
      '#..........#......#.........#..#',
      '#..C...L...#..K...#....L....####',
      '####.#######......#####.#####..#',
      '#......c.......c.......c.......#',
      '#..............................#',
      '#..L...C....C......C....C...L..#',
      '#......####.#####.######.......#',
      '#.BB...#.BB.........BB.#.......#',
      '#.BB...#.BB...C.....BB.#....L..X',
      '#......#####.#####.#####.......X',
      '#....L................BB.......X',
      '#..C..........BB......BB..C....#',
      '################################',
    ],
    guards: [
      { patrol: [[8, 2], [16, 2], [12, 2], [12, 5], [16, 5], [12, 5], [12, 2]], speed: 1.1 },
      { patrol: [[20, 2], [26, 2], [26, 6], [20, 6]], speed: 1.05 },
      { patrol: [[5, 9], [26, 9]], speed: 1.15 },
      { patrol: [[12, 15], [18, 15], [18, 12], [12, 12]], speed: 1.05 },
      { patrol: [[5, 15], [5, 10]], speed: 1.0 },
      {
        // East-lane guard: quiet rounds in the south until the parcel is
        // taken, then he watches the lamplit shortcut to the gate.
        patrol: [[25, 15], [29, 15], [29, 14], [25, 14]],
        parcelPatrol: [[28, 9], [28, 14], [26, 14], [26, 9]],
        parcelTarget: [28, 10],
        speed: 1.05,
        sentinel: true,
      },
      { patrol: [[13, 7], [13, 5], [16, 5], [16, 7]], speed: 0.95 },
    ],
    cameras: [
      { x: 7, y: 8, base: Math.PI / 2, sweep: 1.0, period: 4.6 },
      { x: 15, y: 8, base: Math.PI / 2, sweep: 1.0, period: 5.8 },
      { x: 23, y: 8, base: Math.PI / 2, sweep: 1.0, period: 5.0 },
    ],
    rugRow: 9,
    pebbles: 6, smoke: 3,
  },
];
