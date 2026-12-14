import type { ContradictionChain, Digit } from '../../core/types.ts';
import type { ActiveHint } from './game-store.ts';

export interface ChainOverlayInfo {
  readonly chain: ContradictionChain;
  readonly stepIndex: number;
}

export interface ChainStepCellMeta {
  readonly digit: Digit;
  readonly order: number;
}

export interface HintHighlightInfo {
  readonly focusCells: ReadonlySet<number>;
  readonly placementMap: ReadonlyMap<number, Digit>;
  readonly elimMap: ReadonlyMap<number, ReadonlySet<Digit>>;
  readonly alertCells: ReadonlySet<number>;
  readonly chainAssumeMap: ReadonlyMap<number, Digit>;
  readonly chainStepMap: ReadonlyMap<number, ChainStepCellMeta>;
}

function applyChainOverlay(
  chain: ContradictionChain,
  stepIndex: number,
  placementMap: Map<number, Digit>,
  alertCells: Set<number>,
  chainAssumeMap: Map<number, Digit>,
  chainStepMap: Map<number, ChainStepCellMeta>,
): void {
  const showConclusion = stepIndex >= chain.steps.length + 1;
  if (showConclusion) {
    // Once falsified, retract the hypothetical world completely so only the proven placement shows.
    placementMap.set(chain.startCell, chain.provenDigit);
    return;
  }

  const showContradiction = stepIndex >= chain.steps.length;
  chainAssumeMap.set(chain.startCell, chain.assumedDigit);

  const maxStepVisible = Math.min(stepIndex, chain.steps.length - 1);
  for (let i = 1; i <= maxStepVisible; i++) {
    const st = chain.steps[i]!;
    chainStepMap.set(st.cell, { digit: st.digit, order: i });
  }

  if (showContradiction) {
    for (const c of chain.contradiction.cells) {
      alertCells.add(c);
    }
  }
}

export function buildHintHighlights(
  hint: ActiveHint | null,
  chainOverlay?: ChainOverlayInfo | null,
): HintHighlightInfo {
  const focusCells = new Set<number>();
  const placementMap = new Map<number, Digit>();
  const elimMap = new Map<number, Set<Digit>>();
  const alertCells = new Set<number>();
  const chainAssumeMap = new Map<number, Digit>();
  const chainStepMap = new Map<number, ChainStepCellMeta>();

  if (chainOverlay) {
    applyChainOverlay(
      chainOverlay.chain,
      chainOverlay.stepIndex,
      placementMap,
      alertCells,
      chainAssumeMap,
      chainStepMap,
    );
    return { focusCells, placementMap, elimMap, alertCells, chainAssumeMap, chainStepMap };
  }

  if (!hint) {
    return { focusCells, placementMap, elimMap, alertCells, chainAssumeMap, chainStepMap };
  }

  if (hint.mode === 'wrong-entries') {
    for (const c of hint.wrongCells) alertCells.add(c);
    return { focusCells, placementMap, elimMap, alertCells, chainAssumeMap, chainStepMap };
  }

  if (hint.mode === 'chain') {
    applyChainOverlay(
      hint.chain,
      hint.stepIndex,
      placementMap,
      alertCells,
      chainAssumeMap,
      chainStepMap,
    );
    return { focusCells, placementMap, elimMap, alertCells, chainAssumeMap, chainStepMap };
  }

  if (hint.mode === 'step') {
    const res = hint.result;
    if (res.status === 'step') {
      for (const c of res.step.focusCells) focusCells.add(c);
      for (const p of res.step.placements) placementMap.set(p.cell, p.digit);
      for (const e of res.step.eliminations) {
        const set = elimMap.get(e.cell) ?? new Set<Digit>();
        for (const d of e.digits) set.add(d);
        elimMap.set(e.cell, set);
      }
    } else if (res.status === 'conflict') {
      for (const c of res.conflictCells) alertCells.add(c);
    } else if (res.status === 'contradiction') {
      for (const c of res.contradictionCells) alertCells.add(c);
    } else if (res.status === 'stuck') {
      for (const c of res.bottleneckCells) focusCells.add(c);
    }
  } else {
    const res = hint.result;
    if (res.status === 'placement') {
      for (const c of res.placementStep.focusCells) focusCells.add(c);
      placementMap.set(res.placement.cell, res.placement.digit);
      for (const step of res.eliminationSteps) {
        for (const e of step.eliminations) {
          const set = elimMap.get(e.cell) ?? new Set<Digit>();
          for (const d of e.digits) set.add(d);
          elimMap.set(e.cell, set);
        }
      }
    } else if (res.status === 'conflict') {
      for (const c of res.conflictCells) alertCells.add(c);
    } else if (res.status === 'contradiction') {
      for (const c of res.contradictionCells) alertCells.add(c);
    } else if (res.status === 'stuck') {
      for (const c of res.bottleneckCells) focusCells.add(c);
    }
  }

  return { focusCells, placementMap, elimMap, alertCells, chainAssumeMap, chainStepMap };
}
