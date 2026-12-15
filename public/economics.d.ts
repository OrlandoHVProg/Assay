import type {Opportunity,TaskHypothesis} from '../src/simulation/types.ts';
export function basis(card: Opportunity, task?: TaskHypothesis): string;
export function evaluateBusiness(input: unknown): {
  ratings: Record<string,{score: number|null; weight: number; confidence: number; reason: string; source: string}>;
  plans: Record<string,number|null>[];
  coverage: number; score: number|null; confidence: string; missing: string[];
};
