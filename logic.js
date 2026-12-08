// Sudoku puzzle logic: the generator, the solver and the share codes. It uses nothing
// from the page (no document, no storage), so it loads as a plain script in the
// browser (global SudokuLogic) and as a module in Node, where tests/logic.test.mjs
// checks it.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SudokuLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Clues left on the board per difficulty: fewer clues is a harder puzzle.
  const DIFFICULTIES = { easy: 45, medium: 38, hard: 30 };
  const DEFAULT_DIFFICULTY = 'medium';
  // Search steps allowed per uniqueness check. Running out keeps that clue,
  // so a puzzle never ships unless its single solution was proven.
  const SOLVER_BUDGET = 20000;
  // A shared puzzle needs at least this many clues (17 is the proven minimum for 9 × 9).
  const MIN_SHARED_CLUES = 17;

  function range(n) { return Array.from({ length: n }, (_, i) => i); }

  function shuffled(list) {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function bitCount(x) {
    let count = 0;
    for (; x; x &= x - 1) count++;
    return count;
  }

  // Row, column, box and peers of every cell, for a level's grid.
  function geometry(lv) {
    const n = lv.boxRows * lv.boxCols;
    const boxesAcross = n / lv.boxCols;
    const row = [], col = [], box = [], peers = [];
    for (let i = 0; i < n * n; i++) {
      row[i] = Math.floor(i / n);
      col[i] = i % n;
      box[i] = Math.floor(row[i] / lv.boxRows) * boxesAcross + Math.floor(col[i] / lv.boxCols);
    }
    for (let i = 0; i < n * n; i++) {
      peers[i] = range(n * n).filter(j => j !== i && (row[j] === row[i] || col[j] === col[i] || box[j] === box[i]));
    }
    return { n, row, col, box, peers };
  }

  // A random solved grid: the standard pattern, shuffled by moves that keep it
  // valid (rows within a band, bands, columns within a stack, stacks, symbols).
  function solvedGrid(lv, n) {
    const rows = shuffled(range(n / lv.boxRows))
      .flatMap(band => shuffled(range(lv.boxRows)).map(k => band * lv.boxRows + k));
    const cols = shuffled(range(n / lv.boxCols))
      .flatMap(stack => shuffled(range(lv.boxCols)).map(k => stack * lv.boxCols + k));
    const symbols = shuffled(range(n));
    const pattern = (r, c) => (lv.boxCols * (r % lv.boxRows) + Math.floor(r / lv.boxRows) + c) % n;
    const grid = [];
    for (const r of rows) for (const c of cols) grid.push(symbols[pattern(r, c)]);
    return grid;
  }

  const OUT_OF_BUDGET = new Error('solver budget');

  // Solutions of a grid (-1 = empty), counting no further than 2; 0 if the
  // search ran out of budget. Fills the cell with the fewest options first.
  function countSolutions(cells0, g, capture) {
    const { n, row, col, box } = g;
    const grid = [...cells0];
    const rowUsed = new Array(n).fill(0), colUsed = new Array(n).fill(0), boxUsed = new Array(n).fill(0);
    const empty = [];
    grid.forEach((v, i) => {
      if (v < 0) { empty.push(i); return; }
      const bit = 1 << v;
      rowUsed[row[i]] |= bit; colUsed[col[i]] |= bit; boxUsed[box[i]] |= bit;
    });
    const all = (1 << n) - 1;
    let steps = 0;
    let found = 0;

    function search() {
      if (++steps > SOLVER_BUDGET) throw OUT_OF_BUDGET;
      let best = -1, bestFree = 0, bestCount = n + 1;
      for (const i of empty) {
        if (grid[i] >= 0) continue;
        const free = all & ~(rowUsed[row[i]] | colUsed[col[i]] | boxUsed[box[i]]);
        const count = bitCount(free);
        if (count < bestCount) {
          best = i; bestFree = free; bestCount = count;
          if (count <= 1) break;
        }
      }
      if (best < 0) {                      // all filled: one more solution
        if (capture && !found) capture.splice(0, capture.length, ...grid);
        return ++found >= 2;
      }
      for (let v = 0; v < n; v++) {
        const bit = 1 << v;
        if (!(bestFree & bit)) continue;
        grid[best] = v;
        rowUsed[row[best]] |= bit; colUsed[col[best]] |= bit; boxUsed[box[best]] |= bit;
        const stop = search();
        grid[best] = -1;
        rowUsed[row[best]] &= ~bit; colUsed[col[best]] &= ~bit; boxUsed[box[best]] &= ~bit;
        if (stop) return true;
      }
      return false;
    }

    try {
      search();
    } catch (e) {
      if (e === OUT_OF_BUDGET) return 0;
      throw e;
    }
    return found;
  }

  // Take numbers out of a solved grid in random order, putting back any whose
  // removal would allow a second solution, until the level's clue count.
  function makePuzzle(lv, g, target = lv.clues) {
    const solution = solvedGrid(lv, g.n);
    const puzzle = [...solution];
    let clues = puzzle.length;
    for (const i of shuffled(range(puzzle.length))) {
      if (clues <= target) break;
      const v = puzzle[i];
      puzzle[i] = -1;
      if (countSolutions(puzzle, g) === 1) clues--;
      else puzzle[i] = v;
    }
    return { puzzle, solution, values: [...puzzle], notes: new Array(puzzle.length).fill(0) };
  }

  function formatTime(ms) {
    const total = Math.floor(ms / 1000);
    const h = Math.floor(total / 3600);
    const mm = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    const ss = String(total % 60).padStart(2, '0');
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  // The puzzle as 81 digits, 0 for a blank.
  function puzzleCode(puzzle) {
    return puzzle.map(v => (v < 0 ? '0' : String(v + 1))).join('');
  }

  // A link or a bare 81-digit code: { digits, beat } or null.
  function parseShared(text) {
    const raw = String(text || '').trim();
    const m = raw.match(/(?:^|[#&?])p=(\d{81})(?!\d)/) || raw.replace(/\s+/g, '').match(/^(\d{81})$/);
    if (!m) return null;
    const tm = raw.match(/[#&?]t=(\d{1,9})(?!\d)/);
    return { digits: m[1], beat: tm ? Number(tm[1]) : 0 };
  }

  // Easy, Medium or Hard from the number of clues left.
  function classifyDifficulty(clues) {
    return clues >= 42 ? 'easy' : clues <= 33 ? 'hard' : 'medium';
  }

  // Turns a parsed puzzle into a game, or null unless it is sound: the givens
  // do not clash and there is exactly one solution (the same proof as a made puzzle).
  function buildSharedGame(parsed, geo) {
    const cells = [...parsed.digits].map(ch => Number(ch) - 1);
    const clues = cells.filter(v => v >= 0).length;
    if (clues < MIN_SHARED_CLUES) return null;
    if (cells.some((v, i) => v >= 0 && geo.peers[i].some(j => cells[j] === v))) return null;
    const solution = [];
    if (countSolutions(cells, geo, solution) !== 1) return null;
    return {
      puzzle: cells,
      solution,
      values: [...cells],
      notes: new Array(cells.length).fill(0),
      difficulty: classifyDifficulty(clues),
      elapsed: 0,
      mistakes: 0,
      beat: parsed.beat,
    };
  }

  function bitsToValues(mask, n) {
    const out = [];
    for (let v = 0; v < n; v++) if (mask & (1 << v)) out.push(v);
    return out;
  }

  function buildUnits(geo) {
    const { n, row, col, box } = geo;
    const size = n * n;
    const rows = Array.from({ length: n }, (_, r) => ({ type: 0, index: r, cells: [] }));
    const cols = Array.from({ length: n }, (_, c) => ({ type: 1, index: c, cells: [] }));
    const boxes = Array.from({ length: n }, (_, b) => ({ type: 2, index: b, cells: [] }));
    for (let i = 0; i < size; i++) {
      rows[row[i]].cells.push(i);
      cols[col[i]].cells.push(i);
      boxes[box[i]].cells.push(i);
    }
    return { rows, cols, boxes, all: [...rows, ...cols, ...boxes] };
  }

  // Checks if applying an elimination directly reveals a Naked or Hidden Single.
  // Returns { valid, placement }.
  function inspectElimination(options, eliminations, values, geo, units) {
    const next = [...options];
    let removedDigits = 0;
    const affected = new Set();
    for (const { index, mask } of eliminations) {
      next[index] &= ~mask;
      removedDigits |= mask;
      affected.add(index);
      if (values[index] < 0 && !next[index]) return { valid: false, placement: null };
    }
    // 1. Check if any eliminated cell dropped to a single candidate (Naked Single).
    for (const { index } of eliminations) {
      const m = next[index];
      if (m && (m & (m - 1)) === 0) {
        return {
          valid: true,
          placement: { kind: 'nakedSingle', index, value: Math.log2(m), unitType: null, unitIndex: null },
        };
      }
    }
    // 2. Check if any unit touching an affected cell now has a single spot for a removed digit (Hidden Single).
    const candidateUnits = [];
    const seenUnit = new Set();
    for (const idx of affected) {
      for (const u of [units.rows[geo.row[idx]], units.cols[geo.col[idx]], units.boxes[geo.box[idx]]]) {
        const key = `${u.type}:${u.index}`;
        if (!seenUnit.has(key)) {
          seenUnit.add(key);
          candidateUnits.push(u);
        }
      }
    }
    let found = null;
    for (const unit of candidateUnits) {
      for (let v = 0; v < geo.n; v++) {
        const bit = 1 << v;
        if (!(removedDigits & bit)) continue;
        if (unit.cells.some(i => values[i] === v)) continue;
        const locs = unit.cells.filter(i => values[i] < 0 && (next[i] & bit));
        if (!locs.length) return { valid: false, placement: null };
        if (locs.length === 1 && !found) {
          found = { kind: 'hiddenSingle', index: locs[0], value: v, unitType: unit.type, unitIndex: unit.index };
        }
      }
    }
    return { valid: true, placement: found };
  }

  function buildHiddenSingleProof(target, value, unit, values, geo, units) {
    const { n, row, col, box } = geo;
    const others = unit.cells.filter(j => values[j] < 0 && j !== target);
    if (!others.length) {
      return {
        fullHouse: true,
        blockers: [],
        blockerUnits: [],
        blockedCells: [],
        sightlines: [...unit.cells],
        effort: 0,
      };
    }
    const candidates = [];
    for (let b = 0; b < values.length; b++) {
      if (values[b] !== value) continue;
      const covers = others.filter(j => row[j] === row[b] || col[j] === col[b] || box[j] === box[b]);
      if (!covers.length) continue;
      let via;
      if (unit.type === 2) {
        via = covers.every(j => row[j] === row[b]) ? { type: 0, index: row[b] } : { type: 1, index: col[b] };
      } else if (unit.type === 0) {
        via = covers.every(j => col[j] === col[b]) ? { type: 1, index: col[b] } : { type: 2, index: box[b] };
      } else {
        via = covers.every(j => row[j] === row[b]) ? { type: 0, index: row[b] } : { type: 2, index: box[b] };
      }
      const dist = Math.abs(row[b] - row[target]) + Math.abs(col[b] - col[target]);
      candidates.push({ b, covers, via, dist });
    }

    const uncovered = new Set(others);
    const chosen = [];
    while (uncovered.size) {
      let best = null;
      let bestGain = 0;
      for (const cand of candidates) {
        if (chosen.includes(cand)) continue;
        const gain = cand.covers.filter(j => uncovered.has(j)).length;
        if (!gain) continue;
        if (
          gain > bestGain ||
          (gain === bestGain && (
            (cand.via.type < 2) > (best.via.type < 2) ||
            ((cand.via.type < 2) === (best.via.type < 2) && (cand.dist < best.dist || (cand.dist === best.dist && cand.b < best.b)))
          ))
        ) {
          best = cand;
          bestGain = gain;
        }
      }
      if (!best) break;
      chosen.push(best);
      best.covers.forEach(j => uncovered.delete(j));
    }

    const sightlines = new Set(unit.cells);
    const seenVia = new Set();
    const blockerUnits = [];
    for (const { b, covers, via } of chosen) {
      const key = `${via.type}:${via.index}`;
      if (!seenVia.has(key)) {
        seenVia.add(key);
        blockerUnits.push(via);
      }
      if (via.type === 0) {
        const cols = [col[b], ...covers.map(j => col[j])];
        const cMin = Math.min(...cols), cMax = Math.max(...cols);
        for (let c = cMin; c <= cMax; c++) sightlines.add(via.index * n + c);
      } else if (via.type === 1) {
        const rows = [row[b], ...covers.map(j => row[j])];
        const rMin = Math.min(...rows), rMax = Math.max(...rows);
        for (let r = rMin; r <= rMax; r++) sightlines.add(r * n + via.index);
      } else {
        units.boxes[via.index].cells.forEach(j => sightlines.add(j));
      }
    }

    const blockers = chosen.map(c => c.b);
    return {
      fullHouse: false,
      blockers,
      blockerUnits,
      blockedCells: others,
      sightlines: [...sightlines],
      effort: blockers.length || (others.length + 1),
    };
  }

  function buildNakedSingleProof(target, values, geo, units) {
    const { n, row, col, box } = geo;
    const rawUnits = [units.boxes[box[target]], units.rows[row[target]], units.cols[col[target]]].map(u => {
      let mask = 0;
      const cellByDigit = new Map();
      for (const j of u.cells) {
        const v = values[j];
        if (v >= 0) {
          mask |= 1 << v;
          if (!cellByDigit.has(v)) cellByDigit.set(v, j);
        }
      }
      return { unit: u, mask, count: bitCount(mask), cellByDigit };
    });

    const totalMask = rawUnits.reduce((m, p) => m | p.mask, 0);
    const subsets = [
      [rawUnits[0]], [rawUnits[1]], [rawUnits[2]],
      [rawUnits[0], rawUnits[1]], [rawUnits[0], rawUnits[2]], [rawUnits[1], rawUnits[2]],
      [rawUnits[0], rawUnits[1], rawUnits[2]],
    ];
    let bestSet = rawUnits;
    let bestKey = null;
    for (const sub of subsets) {
      const covered = sub.reduce((m, p) => m | p.mask, 0);
      if (covered !== totalMask) continue;
      const hasBox = sub.some(p => p.unit.type === 2) ? 0 : 1;
      const maxCount = Math.max(...sub.map(p => p.count));
      const key = [sub.length, hasBox, -maxCount];
      if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2] < bestKey[2])))) {
        bestSet = sub;
        bestKey = key;
      }
    }

    const ordered = [...bestSet].sort((a, b) => b.count - a.count || (a.unit.type === 2 ? -1 : b.unit.type === 2 ? 1 : a.unit.type - b.unit.type));
    let remaining = totalMask;
    const blockers = [];
    const proofUnits = [];
    const sightlines = new Set();
    for (const entry of ordered) {
      const contrib = entry.mask & remaining;
      if (!contrib) continue;
      remaining &= ~contrib;
      const digits = bitsToValues(contrib, n);
      for (const d of digits) blockers.push(entry.cellByDigit.get(d));
      proofUnits.push({ type: entry.unit.type, index: entry.unit.index, digits });
      entry.unit.cells.forEach(j => sightlines.add(j));
    }

    return {
      blockers,
      proofUnits,
      sightlines: [...sightlines],
      effort: proofUnits.length || 3,
      primaryCount: proofUnits[0]?.digits.length || 0,
    };
  }

  // Finds the next logical deduction on the board:
  //   Tier 0: Naked Single, Hidden Single
  //   Tier 1: Pointing Pair / Triple (Locked Candidates Type 1)
  //   Tier 2: Box-Line Reduction / Claiming (Locked Candidates Type 2)
  //   Tier 3: Naked Pair
  //   Tier 4: Hidden Pair
  //   Tier 5: Naked Triple
  //   Tier 6: X-Wing
  // Returns null if solved, clashing, contradicted, or no supported deduction exists.
  function findHint(values, geo, opts = {}) {
    const { selected = -1, skipSelected = false, eliminated = null } = opts;
    const { n, row, col, box, peers } = geo;
    const size = values.length;
    const open = [];
    for (let i = 0; i < size; i++) {
      const v = values[i];
      if (v < 0) open.push(i);
      else if (peers[i].some(j => j < i && values[j] === v)) return null;
    }
    if (!open.length) return null;

    const allBits = (1 << n) - 1;
    const options = new Array(size).fill(0);
    for (const i of open) {
      let used = 0;
      for (const j of peers[i]) {
        if (values[j] >= 0) used |= 1 << values[j];
      }
      const elim = eliminated ? (eliminated[i] || 0) : 0;
      options[i] = (allBits & ~used) & ~elim;
      if (!options[i]) return null;
    }

    const units = buildUnits(geo);

    // ── Tier 0: Full House, Hidden Singles, and Naked Singles (ranked by human scanning effort) ──
    // Rank 0: Full House (last empty cell in a row, column, or box)
    // Rank 1: Hidden Single (fewest external blockers first; box preferred over row/col on ties)
    // Rank 2: Naked Single (fewest covering peer units first; most filled primary unit on ties)
    const unitPref = type => (type === 2 ? 0 : type === 0 ? 1 : 2);
    const compareSingle = (a, b) =>
      a.rank - b.rank ||
      a.effort - b.effort ||
      a.unitPref - b.unitPref ||
      b.filled - a.filled ||
      Number(b.selected) - Number(a.selected) ||
      a.i - b.i;

    const deductions = new Map();
    const addSingle = (cand) => {
      const current = deductions.get(cand.i);
      if (current && current.value !== cand.value) return false;
      if (!current || compareSingle(cand, current) < 0) {
        deductions.set(cand.i, cand);
      }
      return true;
    };

    for (const i of open) {
      if ((options[i] & (options[i] - 1)) === 0) {
        const value = Math.log2(options[i]);
        const proof = buildNakedSingleProof(i, values, geo, units);
        if (!addSingle({
          i,
          value,
          rank: 2,
          effort: proof.effort,
          unitPref: proof.proofUnits[0] ? unitPref(proof.proofUnits[0].type) : 3,
          filled: proof.primaryCount,
          selected: i === selected,
          reason: { kind: 'nakedSingle', proof },
        })) return null;
      }
    }

    for (const unit of units.all) {
      const filled = unit.cells.filter(i => values[i] >= 0).length;
      for (let v = 0; v < n; v++) {
        if (unit.cells.some(i => values[i] === v)) continue;
        const bit = 1 << v;
        const locs = unit.cells.filter(i => values[i] < 0 && (options[i] & bit));
        if (!locs.length) return null;
        if (locs.length === 1) {
          const proof = buildHiddenSingleProof(locs[0], v, unit, values, geo, units);
          if (!addSingle({
            i: locs[0],
            value: v,
            rank: proof.fullHouse ? 0 : 1,
            effort: proof.effort,
            unitPref: unitPref(unit.type),
            filled,
            selected: locs[0] === selected,
            reason: {
              kind: 'hiddenSingle',
              fullHouse: proof.fullHouse,
              unitType: unit.type,
              unitIndex: unit.index,
              cells: unit.cells,
              proof,
            },
          })) return null;
        }
      }
    }

    if (deductions.size) {
      const inferred = [...deductions.values()];
      const filtered = skipSelected ? inferred.filter(h => h.i !== selected) : inferred;
      const source = filtered.length ? filtered : inferred;
      source.sort(compareSingle);
      const best = source[0];
      const isNaked = best.reason.kind === 'nakedSingle';
      const proof = best.reason.proof;
      const placement = {
        kind: best.reason.kind,
        index: best.i,
        value: best.value,
        unitType: isNaked ? null : best.reason.unitType,
        unitIndex: isNaked ? null : best.reason.unitIndex,
      };
      return {
        kind: best.reason.kind,
        fullHouse: !isNaked && Boolean(best.reason.fullHouse),
        index: best.i,
        value: best.value,
        values: [best.value],
        unitType: placement.unitType,
        unitIndex: placement.unitIndex,
        cells: isNaked ? [best.i] : [best.i, ...proof.blockedCells],
        sightlines: proof.sightlines,
        focusCells: [],
        focusMask: 0,
        blockers: proof.blockers,
        blockerUnits: isNaked ? [] : proof.blockerUnits,
        blockedCells: isNaked ? [] : proof.blockedCells,
        proofUnits: isNaked ? proof.proofUnits : [],
        eliminations: [],
        placement,
        options,
      };
    }

    // ── Tiers 1–6: Beyond Singles ──
    const candidates = [];
    const recordElim = (tier, data) => {
      const { valid, placement } = inspectElimination(options, data.eliminations, values, geo, units);
      if (!valid) return;
      const elimCount = data.eliminations.reduce((sum, e) => sum + bitCount(e.mask), 0);
      const displayCells = new Set([...data.focusCells, ...data.eliminations.map(e => e.index)]);
      if (placement) displayCells.add(placement.index);
      candidates.push({
        ...data,
        tier,
        elimCount,
        index: placement ? placement.index : data.eliminations[0].index,
        value: placement ? placement.value : -1,
        cells: [...displayCells],
        blockers: [],
        placement,
        options,
      });
    };

    // Tier 1: Pointing Pair / Triple (box -> row or col)
    for (const boxUnit of units.boxes) {
      for (let v = 0; v < n; v++) {
        const bit = 1 << v;
        const locs = boxUnit.cells.filter(i => values[i] < 0 && (options[i] & bit));
        if (locs.length < 2) continue;
        if (locs.every(i => row[i] === row[locs[0]])) {
          const r = row[locs[0]];
          const elims = units.rows[r].cells
            .filter(i => box[i] !== boxUnit.index && values[i] < 0 && (options[i] & bit))
            .map(i => ({ index: i, mask: bit }));
          if (elims.length) {
            recordElim(1, {
              kind: 'pointing',
              values: [v],
              sourceUnitType: 2,
              sourceUnitIndex: boxUnit.index,
              targetUnitType: 0,
              targetUnitIndex: r,
              focusCells: locs,
              focusMask: bit,
              eliminations: elims,
            });
          }
        }
        if (locs.every(i => col[i] === col[locs[0]])) {
          const c = col[locs[0]];
          const elims = units.cols[c].cells
            .filter(i => box[i] !== boxUnit.index && values[i] < 0 && (options[i] & bit))
            .map(i => ({ index: i, mask: bit }));
          if (elims.length) {
            recordElim(1, {
              kind: 'pointing',
              values: [v],
              sourceUnitType: 2,
              sourceUnitIndex: boxUnit.index,
              targetUnitType: 1,
              targetUnitIndex: c,
              focusCells: locs,
              focusMask: bit,
              eliminations: elims,
            });
          }
        }
      }
    }

    // Tier 2: Box-Line Reduction / Claiming (row or col -> box)
    for (const lineUnit of [...units.rows, ...units.cols]) {
      for (let v = 0; v < n; v++) {
        const bit = 1 << v;
        const locs = lineUnit.cells.filter(i => values[i] < 0 && (options[i] & bit));
        if (locs.length < 2) continue;
        const b = box[locs[0]];
        if (!locs.every(i => box[i] === b)) continue;
        const elims = units.boxes[b].cells
          .filter(i => (lineUnit.type === 0 ? row[i] !== lineUnit.index : col[i] !== lineUnit.index)
            && values[i] < 0 && (options[i] & bit))
          .map(i => ({ index: i, mask: bit }));
        if (elims.length) {
          recordElim(2, {
            kind: 'claiming',
            values: [v],
            sourceUnitType: lineUnit.type,
            sourceUnitIndex: lineUnit.index,
            targetUnitType: 2,
            targetUnitIndex: b,
            focusCells: locs,
            focusMask: bit,
            eliminations: elims,
          });
        }
      }
    }

    // Tier 3: Naked Pair
    for (const unit of units.all) {
      const pairs = unit.cells.filter(i => values[i] < 0 && bitCount(options[i]) === 2);
      for (let a = 0; a < pairs.length; a++) {
        for (let b = a + 1; b < pairs.length; b++) {
          const i1 = pairs[a], i2 = pairs[b];
          if (options[i1] !== options[i2]) continue;
          const mask = options[i1];
          const elims = [];
          for (const j of unit.cells) {
            if (j === i1 || j === i2 || values[j] >= 0) continue;
            const hit = options[j] & mask;
            if (hit) elims.push({ index: j, mask: hit });
          }
          if (elims.length) {
            recordElim(3, {
              kind: 'nakedPair',
              values: bitsToValues(mask, n),
              unitType: unit.type,
              unitIndex: unit.index,
              focusCells: [i1, i2],
              focusMask: mask,
              eliminations: elims,
            });
          }
        }
      }
    }

    // Tier 4: Hidden Pair
    for (const unit of units.all) {
      const byDigit = [];
      for (let v = 0; v < n; v++) {
        if (unit.cells.some(i => values[i] === v)) continue;
        const locs = unit.cells.filter(i => values[i] < 0 && (options[i] & (1 << v)));
        if (locs.length === 2) byDigit.push({ v, locs });
      }
      for (let a = 0; a < byDigit.length; a++) {
        for (let b = a + 1; b < byDigit.length; b++) {
          const d1 = byDigit[a], d2 = byDigit[b];
          if (d1.locs[0] !== d2.locs[0] || d1.locs[1] !== d2.locs[1]) continue;
          const [i1, i2] = d1.locs;
          const pairMask = (1 << d1.v) | (1 << d2.v);
          const elims = [];
          for (const i of [i1, i2]) {
            const extra = options[i] & ~pairMask;
            if (extra) elims.push({ index: i, mask: extra });
          }
          if (elims.length) {
            recordElim(4, {
              kind: 'hiddenPair',
              values: [d1.v, d2.v],
              unitType: unit.type,
              unitIndex: unit.index,
              focusCells: [i1, i2],
              focusMask: pairMask,
              eliminations: elims,
            });
          }
        }
      }
    }

    // Tier 5: Naked Triple
    for (const unit of units.all) {
      const elig = unit.cells.filter(i => {
        const c = values[i] < 0 ? bitCount(options[i]) : 0;
        return c >= 2 && c <= 3;
      });
      for (let a = 0; a < elig.length; a++) {
        for (let b = a + 1; b < elig.length; b++) {
          const m2 = options[elig[a]] | options[elig[b]];
          if (bitCount(m2) > 3) continue;
          for (let c = b + 1; c < elig.length; c++) {
            const i1 = elig[a], i2 = elig[b], i3 = elig[c];
            const mask = m2 | options[i3];
            if (bitCount(mask) !== 3) continue;
            const elims = [];
            for (const j of unit.cells) {
              if (j === i1 || j === i2 || j === i3 || values[j] >= 0) continue;
              const hit = options[j] & mask;
              if (hit) elims.push({ index: j, mask: hit });
            }
            if (elims.length) {
              recordElim(5, {
                kind: 'nakedTriple',
                values: bitsToValues(mask, n),
                unitType: unit.type,
                unitIndex: unit.index,
                focusCells: [i1, i2, i3],
                focusMask: mask,
                eliminations: elims,
              });
            }
          }
        }
      }
    }

    // Tier 6: X-Wing (rows -> cols and cols -> rows)
    for (let v = 0; v < n; v++) {
      const bit = 1 << v;
      const rowPairs = [];
      for (const ru of units.rows) {
        const locs = ru.cells.filter(i => values[i] < 0 && (options[i] & bit));
        if (locs.length === 2) rowPairs.push({ r: ru.index, c1: col[locs[0]], c2: col[locs[1]], locs });
      }
      for (let a = 0; a < rowPairs.length; a++) {
        for (let b = a + 1; b < rowPairs.length; b++) {
          const p1 = rowPairs[a], p2 = rowPairs[b];
          if (p1.c1 !== p2.c1 || p1.c2 !== p2.c2) continue;
          const elims = [...units.cols[p1.c1].cells, ...units.cols[p1.c2].cells]
            .filter(i => row[i] !== p1.r && row[i] !== p2.r && values[i] < 0 && (options[i] & bit))
            .map(i => ({ index: i, mask: bit }));
          if (elims.length) {
            recordElim(6, {
              kind: 'xWing',
              values: [v],
              baseUnitType: 0,
              baseUnits: [p1.r, p2.r],
              coverUnitType: 1,
              coverUnits: [p1.c1, p1.c2],
              focusCells: [...p1.locs, ...p2.locs],
              focusMask: bit,
              eliminations: elims,
            });
          }
        }
      }
      const colPairs = [];
      for (const cu of units.cols) {
        const locs = cu.cells.filter(i => values[i] < 0 && (options[i] & bit));
        if (locs.length === 2) colPairs.push({ c: cu.index, r1: row[locs[0]], r2: row[locs[1]], locs });
      }
      for (let a = 0; a < colPairs.length; a++) {
        for (let b = a + 1; b < colPairs.length; b++) {
          const p1 = colPairs[a], p2 = colPairs[b];
          if (p1.r1 !== p2.r1 || p1.r2 !== p2.r2) continue;
          const elims = [...units.rows[p1.r1].cells, ...units.rows[p1.r2].cells]
            .filter(i => col[i] !== p1.c && col[i] !== p2.c && values[i] < 0 && (options[i] & bit))
            .map(i => ({ index: i, mask: bit }));
          if (elims.length) {
            recordElim(6, {
              kind: 'xWing',
              values: [v],
              baseUnitType: 1,
              baseUnits: [p1.c, p2.c],
              coverUnitType: 0,
              coverUnits: [p1.r1, p1.r2],
              focusCells: [...p1.locs, ...p2.locs],
              focusMask: bit,
              eliminations: elims,
            });
          }
        }
      }
    }

    if (!candidates.length) return null;

    // Prefer eliminations that directly unlock a placement (starting with simpler tiers),
    // then fall back to the simplest elimination technique with the most eliminations.
    const priorityGroup = (h) => (h.placement ? (h.tier <= 4 ? 0 : 1) : 2);
    candidates.sort((a, b) =>
      priorityGroup(a) - priorityGroup(b) ||
      a.tier - b.tier ||
      b.elimCount - a.elimCount ||
      a.index - b.index
    );
    const chosen = candidates[0];
    delete chosen.tier;
    delete chosen.elimCount;
    return chosen;
  }

  return {
    DIFFICULTIES, DEFAULT_DIFFICULTY, SOLVER_BUDGET, MIN_SHARED_CLUES,
    range, shuffled, bitCount, geometry, solvedGrid, countSolutions, makePuzzle,
    formatTime, puzzleCode, parseShared, classifyDifficulty, buildSharedGame, findHint,
  };
});
