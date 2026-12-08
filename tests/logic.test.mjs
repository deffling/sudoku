// Tests for logic.js: run with  node --test "tests/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const Logic = createRequire(import.meta.url)('../logic.js');
const LEVEL = { boxRows: 3, boxCols: 3, clues: 38 };
const geo = Logic.geometry(LEVEL);

const clueCount = puzzle => puzzle.filter(v => v >= 0).length;

// Every row, column and box holds each of the digits 0 to 8 exactly once.
function isValidSolution(grid) {
  if (grid.length !== 81 || grid.some(v => !Number.isInteger(v) || v < 0 || v > 8)) return false;
  const groups = Array.from({ length: 27 }, () => new Set());
  grid.forEach((v, i) => {
    groups[geo.row[i]].add(v);
    groups[9 + geo.col[i]].add(v);
    groups[18 + geo.box[i]].add(v);
  });
  return groups.every(set => set.size === 9);
}

test('geometry: 81 cells, 20 peers each, nine boxes of nine', () => {
  assert.equal(geo.n, 9);
  assert.equal(geo.peers.length, 81);
  assert.ok(geo.peers.every(p => p.length === 20));
  for (let b = 0; b < 9; b++) assert.equal(geo.box.filter(x => x === b).length, 9);
});

for (const [level, target] of Object.entries(Logic.DIFFICULTIES)) {
  test(`makePuzzle (${level}): valid solution, matching clues, exactly one solution`, () => {
    for (let k = 0; k < 3; k++) {
      const game = Logic.makePuzzle(LEVEL, geo, target);
      assert.ok(isValidSolution(game.solution), 'solution is a valid grid');
      game.puzzle.forEach((v, i) => {
        if (v >= 0) assert.equal(v, game.solution[i], `clue ${i} matches the solution`);
      });
      assert.ok(clueCount(game.puzzle) >= target, `at least ${target} clues stay`);
      assert.equal(Logic.countSolutions(game.puzzle, geo), 1, 'exactly one solution');
      assert.deepEqual(game.values, game.puzzle);
      assert.ok(game.notes.length === 81 && game.notes.every(n => n === 0));
    }
  });
}

test('countSolutions: a solved grid has one, an empty grid stops at two, capture gets the first', () => {
  const { solution } = Logic.makePuzzle(LEVEL, geo, 45);
  assert.equal(Logic.countSolutions(solution, geo), 1);
  assert.equal(Logic.countSolutions(new Array(81).fill(-1), geo), 2);
  const captured = [];
  const game = Logic.makePuzzle(LEVEL, geo, 45);
  assert.equal(Logic.countSolutions(game.puzzle, geo, captured), 1);
  assert.deepEqual(captured, game.solution);
});

test('share code: round trip through a link keeps the puzzle, its solution and the time to beat', () => {
  const game = Logic.makePuzzle(LEVEL, geo, 38);
  const code = Logic.puzzleCode(game.puzzle);
  assert.match(code, /^[0-9]{81}$/);
  const link = `https://example.test/sudoku/sudoku.html#p=${code}&t=76534`;
  const parsed = Logic.parseShared(link);
  assert.deepEqual(parsed, { digits: code, beat: 76534 });
  const shared = Logic.buildSharedGame(parsed, geo);
  assert.deepEqual(shared.puzzle, game.puzzle);
  assert.deepEqual(shared.solution, game.solution);
  assert.equal(shared.beat, 76534);
  assert.equal(shared.elapsed, 0);
  assert.equal(shared.mistakes, 0);
});

test('share code: a bare code, extra spaces and no time all parse', () => {
  const code = Logic.puzzleCode(Logic.makePuzzle(LEVEL, geo, 45).puzzle);
  assert.deepEqual(Logic.parseShared(`  ${code}\n`), { digits: code, beat: 0 });
  assert.deepEqual(Logic.parseShared(`#p=${code}`), { digits: code, beat: 0 });
  assert.deepEqual(Logic.parseShared(`?x=1&p=${code}&t=5`), { digits: code, beat: 5 });
});

test('share code: text that is not an 81-digit puzzle is refused', () => {
  const code = Logic.puzzleCode(Logic.makePuzzle(LEVEL, geo, 45).puzzle);
  for (const bad of ['', null, undefined, '12345', code.slice(1), `${code}0`, `#p=${code}0`, `#p=${code.slice(1)}`, 'x'.repeat(81)]) {
    assert.equal(Logic.parseShared(bad), null, `refuses ${JSON.stringify(bad)?.slice(0, 20)}`);
  }
});

test('buildSharedGame refuses unsound puzzles', () => {
  const game = Logic.makePuzzle(LEVEL, geo, 38);
  const build = cells => Logic.buildSharedGame({ digits: cells.map(v => (v < 0 ? '0' : String(v + 1))).join(''), beat: 0 }, geo);

  assert.equal(build(new Array(81).fill(-1)), null, 'too few clues');

  const few = new Array(81).fill(-1);
  game.solution.slice(0, 16).forEach((v, i) => { few[i] = v; });
  assert.equal(build(few), null, '16 clues is below the minimum');

  const many = new Array(81).fill(-1);
  game.solution.slice(0, 25).forEach((v, i) => { many[i] = v; });
  assert.equal(build(many), null, 'several solutions');

  const clash = new Array(81).fill(-1);
  game.solution.slice(0, 20).forEach((v, i) => { clash[i] = v; });
  clash[1] = clash[0];   // cells 0 and 1 share a row
  assert.equal(build(clash), null, 'two equal digits that see each other');

  // A puzzle whose clues do not clash cell to cell but cannot be completed.
  let unsolvable = null;
  outer: for (let i = 0; i < 81 && !unsolvable; i++) {
    if (game.puzzle[i] < 0) continue;
    for (let v = 0; v < 9; v++) {
      if (v === game.puzzle[i]) continue;
      const cells = [...game.puzzle];
      cells[i] = v;
      if (geo.peers[i].some(j => cells[j] === v)) continue;
      if (Logic.countSolutions(cells, geo) === 0) { unsolvable = cells; break outer; }
    }
  }
  assert.ok(unsolvable, 'found an unsolvable variant to test with');
  assert.equal(build(unsolvable), null, 'no solution');
});

test('buildSharedGame rates a puzzle by its clue count', () => {
  assert.equal(Logic.classifyDifficulty(45), 'easy');
  assert.equal(Logic.classifyDifficulty(42), 'easy');
  assert.equal(Logic.classifyDifficulty(41), 'medium');
  assert.equal(Logic.classifyDifficulty(38), 'medium');
  assert.equal(Logic.classifyDifficulty(34), 'medium');
  assert.equal(Logic.classifyDifficulty(33), 'hard');
  assert.equal(Logic.classifyDifficulty(30), 'hard');
  const easy = Logic.makePuzzle(LEVEL, geo, 45);
  const built = Logic.buildSharedGame({ digits: Logic.puzzleCode(easy.puzzle), beat: 0 }, geo);
  assert.equal(built.difficulty, Logic.classifyDifficulty(clueCount(easy.puzzle)));
});

test('formatTime: minutes and seconds, hours only when needed', () => {
  assert.equal(Logic.formatTime(0), '00:00');
  assert.equal(Logic.formatTime(999), '00:00');
  assert.equal(Logic.formatTime(59999), '00:59');
  assert.equal(Logic.formatTime(75000), '01:15');
  assert.equal(Logic.formatTime(3599000), '59:59');
  assert.equal(Logic.formatTime(3600000), '1:00:00');
  assert.equal(Logic.formatTime(3725000), '1:02:05');
});

test('shuffled keeps every item and range counts up', () => {
  assert.deepEqual(Logic.range(4), [0, 1, 2, 3]);
  const list = Logic.range(50);
  assert.deepEqual([...Logic.shuffled(list)].sort((a, b) => a - b), list);
  assert.deepEqual(list, Logic.range(50), 'the input is not changed');
});

test('findHint: returns null on solved, clashing, or contradicted boards', () => {
  const game = Logic.makePuzzle(LEVEL, geo, 38);
  // 1. Solved board
  assert.equal(Logic.findHint(game.solution, geo), null, 'solved board returns null');

  // 2. Clashing board (two equal digits in same row)
  const clashing = [...game.puzzle];
  const firstOpen = clashing.findIndex(v => v < 0);
  const secondOpen = clashing.findIndex((v, i) => i > firstOpen && v < 0);
  clashing[firstOpen] = 0;
  clashing[secondOpen] = 0; // if they see each other, or let's force a peer clash
  // Better: find two indices that are peers and set them both to 0
  const i0 = 0;
  const i1 = geo.peers[0][0];
  const clashingPeer = [...game.solution];
  clashingPeer[i0] = 5;
  clashingPeer[i1] = 5;
  assert.equal(Logic.findHint(clashingPeer, geo), null, 'clashing board returns null');

  // 3. Contradicted board (cell with no options left)
  // We can simulate via eliminated or by creating a dead end
  const empty = new Array(81).fill(-1);
  // If we eliminate all bits for cell 0
  const eliminated = new Array(81).fill(0);
  eliminated[0] = 0x1ff; // eliminate all 9 candidates
  assert.equal(Logic.findHint(empty, geo, { eliminated }), null, 'contradicted board returns null');
});

test('findHint: detects Naked Single and Hidden Single', () => {
  const game = Logic.makePuzzle(LEVEL, geo, 38);
  // Find a hint on game.puzzle
  const hint = Logic.findHint(game.puzzle, geo);
  assert.ok(hint, 'finds a hint on a valid puzzle');
  assert.ok(['nakedSingle', 'hiddenSingle'].includes(hint.kind), 'first hint is a Single');
  assert.equal(hint.placement.value, game.solution[hint.placement.index], 'placement value matches solution');
});

test('findHint: detects Pointing Pair and unlocks placement via elimination', () => {
  // Construct a board where box 0 has a Pointing Pair on digit 0 in row 0 (indices 0, 1),
  // which eliminates digit 0 from indices 3, 4, 5 in row 0, leaving index 3 with only candidate 4 (Naked Single).
  const empty = new Array(81).fill(-1);
  const candArray = Array.from({ length: 81 }, () => 0x1ff);

  // Box 0 consists of rows 0,1,2 and cols 0,1,2.
  // Indices for box 0: 0,1,2, 9,10,11, 18,19,20.
  // Row 0 indices: 0,1,2,3,4,5,6,7,8.
  // Let's restrict digit 0 (bit 0):
  // Keep bit 0 in box 0 row 0 (indices 0, 1).
  // Remove bit 0 from box 0 rows 1 and 2 (indices 9,10,11,18,19,20).
  // Also keep bit 0 in row 0 outside box 0 (indices 3,4,5,6,7,8) so it's not a hidden single yet, OR remove it from indices 4..8 so indices 0,1 point to row 0.
  // Wait, the test helper suggestion:
  // "for pointing on digit 0 in box 0 -> row 0: remove bit 0 from box 0's cells in rows 1 and 2... keep bit 0 in box 0 row 0 (indices 0,1) and in row 0 outside box 0 (e.g. indices 3..8).
  // If you remove bit 0 from index 2 too, indices 0 and 1 are a Pointing Pair in box 0 -> row 0, eliminating bit 0 from indices 3..8!
  // And if index 3 only has candidates {0, 4}, eliminating bit 0 unlocks Naked Single 4 at index 3!"

  const allowed = candArray.map(m => 0x1ff);
  // Remove bit 0 from box 0 rows 1 & 2
  for (const idx of [9,10,11,18,19,20]) allowed[idx] &= ~1;
  // Remove bit 0 from index 2 (so box 0 digit 0 is only in indices 0,1 which are in row 0)
  allowed[2] &= ~1;
  // Remove bit 0 from row 0 outside box 0 (indices 3..8) except we want index 3 to have candidates {0, 4} (bits 0 and 4).
  // For indices 4..8, remove bit 0.
  for (const idx of [4,5,6,7,8]) allowed[idx] &= ~1;
  // Index 3 has candidates {0, 4} (bits 0 and 4, i.e., 1 | 16 = 17).
  allowed[3] = 1 | 16;

  // Ensure every digit 0..8 appears >= 2 times or has enough candidates everywhere so no other technique triggers first.
  // Setting all other cells to 0x1ff ensures rich candidate sets.
  const eliminated = allowed.map(m => 0x1ff & ~m);
  const hint = Logic.findHint(empty, geo, { eliminated });
  assert.ok(hint, 'finds a hint');
  // It should detect pointing or nakedSingle resulting from it
  assert.ok(['pointing', 'nakedSingle'].includes(hint.kind));
});

test('findHint: detects Box-Line Reduction / Claiming', () => {
  const empty = new Array(81).fill(-1);
  const allowed = Array.from({ length: 81 }, () => 0x1ff);

  // Claiming: digit v in row r is restricted to box b, eliminating v from rest of box b.
  // Let's take row 0. Box for row 0 col 0,1,2 is box 0.
  // Restrict digit 0 in row 0 to columns 0,1 (indices 0, 1) which are in box 0.
  // Remove digit 0 from row 0 columns 3..8 (indices 3..8).
  for (const idx of [3,4,5,6,7,8]) allowed[idx] &= ~1;
  // Also remove digit 0 from other cells in box 0 (rows 1,2, indices 9,10,11,18,19,20) so digit 0 in box 0 only appears in row 0? Wait, for claiming, digit 0 in row 0 is restricted to box 0 (indices 0,1). That means digit 0 in row 0 cannot be in other boxes, which is automatically true since indices 0..8 are all in boxes 0, 1, 2. But we need digit 0 in row 0 to be *only* in box 0 (i.e. indices 0,1). That's what we did by removing bit 0 from indices 3..8!
  // Then digit 0 can be eliminated from the rest of box 0 (rows 1, 2: indices 9,10,11,18,19,20).
  // Let's ensure indices 9 or 10 have bit 0 so there is an elimination.
  // (By default allowed has bit 0 everywhere else, so box 0 rows 1,2 have bit 0).

  const eliminated = allowed.map(m => 0x1ff & ~m);
  const hint = Logic.findHint(empty, geo, { eliminated });
  assert.ok(hint);
  assert.equal(hint.kind, 'claiming');
  assert.equal(hint.sourceUnitType, 0);
  assert.equal(hint.targetUnitType, 2);
  assert.equal(hint.targetUnitIndex, 0);
  assert.ok(hint.eliminations.some(e => e.index === 9 && e.mask === 1));
});

test('findHint: detects Naked Pair', () => {
  const empty = new Array(81).fill(-1);
  const allowed = Array.from({ length: 81 }, () => 0x1ff);
  // Naked pair {0, 1} in row 0 across two boxes (col 0 and col 4) eliminates {0, 1} from rest of row 0.
  allowed[0] = 3;
  allowed[4] = 3;

  const eliminated = allowed.map(m => 0x1ff & ~m);
  const hint = Logic.findHint(empty, geo, { eliminated });
  assert.ok(hint);
  assert.equal(hint.kind, 'nakedPair');
  assert.deepEqual(hint.focusCells, [0, 4]);
  assert.deepEqual(hint.values, [0, 1]);
  assert.equal(hint.eliminations.length, 7);
});

test('findHint: detects Hidden Pair', () => {
  const empty = new Array(81).fill(-1);
  const allowed = Array.from({ length: 81 }, () => 0x1ff);
  // Hidden pair {0, 1} in row 0 across two boxes (col 0 and col 4), each with extra candidates to prune.
  allowed[0] = 1 | 2 | 4 | 8;
  allowed[4] = 1 | 2 | 16 | 32;
  for (const idx of [1, 2, 3, 5, 6, 7, 8]) allowed[idx] &= ~(1 | 2);

  const eliminated = allowed.map(m => 0x1ff & ~m);
  const hint = Logic.findHint(empty, geo, { eliminated });
  assert.ok(hint);
  assert.equal(hint.kind, 'hiddenPair');
  assert.deepEqual(hint.focusCells, [0, 4]);
  assert.deepEqual(hint.values, [0, 1]);
  assert.deepEqual(hint.eliminations, [
    { index: 0, mask: 4 | 8 },
    { index: 4, mask: 16 | 32 },
  ]);
});

test('findHint: detects Naked Triple', () => {
  const empty = new Array(81).fill(-1);
  const allowed = Array.from({ length: 81 }, () => 0x1ff);
  // Naked triple {0, 1, 2} in row 0 across three boxes (cols 0, 3, 6).
  allowed[0] = 1 | 2;
  allowed[3] = 2 | 4;
  allowed[6] = 1 | 4;

  const eliminated = allowed.map(m => 0x1ff & ~m);
  const hint = Logic.findHint(empty, geo, { eliminated });
  assert.ok(hint);
  assert.equal(hint.kind, 'nakedTriple');
  assert.deepEqual(hint.focusCells, [0, 3, 6]);
  assert.deepEqual(hint.values, [0, 1, 2]);
  assert.equal(hint.eliminations.length, 6);
});

test('findHint: detects X-Wing', () => {
  const empty = new Array(81).fill(-1);
  const allowed = Array.from({ length: 81 }, () => 0x1ff);
  // X-Wing on digit 0 in rows 0 & 3, cols 0 & 4 (four distinct boxes), eliminating digit 0 from rest of cols 0 & 4.
  for (let c = 0; c < 9; c++) {
    if (c === 0 || c === 4) continue;
    allowed[0 * 9 + c] &= ~1;
    allowed[3 * 9 + c] &= ~1;
  }

  const eliminated = allowed.map(m => 0x1ff & ~m);
  const hint = Logic.findHint(empty, geo, { eliminated });
  assert.ok(hint);
  assert.equal(hint.kind, 'xWing');
  assert.deepEqual(hint.values, [0]);
  assert.deepEqual(hint.baseUnits, [0, 3]);
  assert.deepEqual(hint.coverUnits, [0, 4]);
  assert.equal(hint.eliminations.length, 14);
});

test('findHint: soundness on generated Hard puzzles', () => {
  for (let i = 0; i < 10; i++) {
    const game = Logic.makePuzzle(LEVEL, geo, 30);
    const values = [...game.puzzle];
    const eliminated = new Array(81).fill(0);

    let steps = 0;
    while (steps < 200) {
      const hint = Logic.findHint(values, geo, { eliminated });
      if (!hint) break;

      if (hint.placement) {
        const { index, value } = hint.placement;
        assert.equal(value, game.solution[index], `placement at index ${index} matches solution digit`);
        values[index] = value;
      }
      if (hint.eliminations && hint.eliminations.length > 0) {
        for (const { index, mask } of hint.eliminations) {
          assert.equal((mask & (1 << game.solution[index])), 0, `eliminated mask does not include true solution digit at index ${index}`);
          eliminated[index] |= mask;
        }
      }
      steps++;
    }
  }
});

test('findHint: ranks 1-blocker Hidden Single ahead of multi-unit Naked Single, then cascades to Full House', () => {
  const code =
    '002006749' +
    '010040080' +
    '097000630' +
    '000000500' +
    '000320004' +
    '609800120' +
    '078000010' +
    '000004007' +
    '164000050';
  const values = [...code].map(ch => Number(ch) - 1);

  // Move 1: 1 in row 2 (R2C2 = index 10) blocks R2C7 and R2C9 in box 3 -> Hidden Single 1 at R3C9 (index 26).
  const h1 = Logic.findHint(values, geo);
  assert.ok(h1);
  assert.equal(h1.kind, 'hiddenSingle');
  assert.equal(h1.fullHouse, false);
  assert.equal(h1.index, 26); // row 3, col 9
  assert.equal(h1.value, 0);  // digit 1
  assert.deepEqual(h1.blockers, [10]); // R2C2 only
  assert.deepEqual(h1.blockedCells, [15, 17]); // R2C7, R2C9

  // Apply Move 1 -> Move 2: 5 in col 7 (R4C7 = index 33) blocks R2C7 -> Hidden Single 5 at R2C9 (index 17).
  values[h1.index] = h1.value;
  const h2 = Logic.findHint(values, geo);
  assert.ok(h2);
  assert.equal(h2.kind, 'hiddenSingle');
  assert.equal(h2.fullHouse, false);
  assert.equal(h2.index, 17); // row 2, col 9
  assert.equal(h2.value, 4);  // digit 5
  assert.deepEqual(h2.blockers, [33]); // R4C7 only

  // Apply Move 2 -> Move 3: Full House 2 at R2C7 (index 15), last empty cell in box 3.
  values[h2.index] = h2.value;
  const h3 = Logic.findHint(values, geo);
  assert.ok(h3);
  assert.equal(h3.kind, 'hiddenSingle');
  assert.equal(h3.fullHouse, true);
  assert.equal(h3.index, 15); // row 2, col 7
  assert.equal(h3.value, 1);  // digit 2
  assert.deepEqual(h3.blockers, []);
});

test('findHint: Naked Single proof drops redundant units and duplicate blockers', () => {
  // Put a Naked Single at R2C7 (index 15) where Box 3 has {3,4,6,7,8,9}, Col 7 has {1,5},
  // AND Row 2 ALSO has duplicate {1,4}. Keep R2C9 & R3C9 filled? No, leave other cells open without creating
  // any Full House or Hidden Single by constructing candidates directly with `values` + `eliminated` = null?
  // Simplest: place digits only around R2C7 so R2C7 is the sole Single on the board!
  const values = new Array(81).fill(-1);
  // Box 3: 7,4,9 in row 1; 8 at R2C8; 6,3 in row 3 -> 6 digits {3,4,6,7,8,9}
  values[6] = 6; values[7] = 3; values[8] = 8;
  values[16] = 7;
  values[24] = 5; values[25] = 2;
  // Col 7: 5 at R4C7 (index 33), 1 at R6C7 (index 51) -> remaining 2 digits {1,5}
  values[33] = 4;
  values[51] = 0;
  // Redundant duplicates in Row 2: 1 at R2C2 (index 10) and 4 at R2C5 (index 13)
  // Wait: 1 at R2C2 would make 1 a Hidden Single at R3C9! So put 1 at R2C2 only if R3C9 is blocked differently?
  // Instead, leave R2C9 & R3C9 open and don't put 1 in Row 2; put duplicate 4 (index 13) and duplicate 5 (index 10) in Row 2,
  // and place 2 at R5C9 (index 44)? No, even simpler: put duplicate 4 (R2C5) and duplicate 6 (R2C2) in Row 2!
  // Neither 4 nor 6 is missing from Box 3, so Box 3 has NO Hidden Single for 1, 2, or 5!
  values[10] = 5; // duplicate 6 in Row 2
  values[13] = 3; // duplicate 4 in Row 2

  const hint = Logic.findHint(values, geo);
  assert.ok(hint);
  assert.equal(hint.kind, 'nakedSingle');
  assert.equal(hint.index, 15); // R2C7
  assert.equal(hint.value, 1);  // digit 2
  // Minimal proof should pick ONLY Box 3 (6 digits) + Col 7 (2 digits), dropping Row 2 & its duplicates!
  assert.equal(hint.proofUnits.length, 2);
  assert.equal(hint.blockers.length, 8);
  assert.equal(new Set(hint.blockers.map(i => values[i])).size, 8, 'one witness per ruled-out digit');
  assert.ok(!hint.blockers.includes(10) && !hint.blockers.includes(13), 'redundant Row 2 duplicates excluded');
});


