import type { ContrastTest, InterviewNote, OpportunitySignalEvidence } from '../src/simulation/types.ts';
export function conflictingTest(card: object): ContrastTest | undefined;
export function interviewEvidence(card: object): OpportunitySignalEvidence[];
export function interviewRound(card: object): {
  number: number; notes: Map<number, InterviewNote>; ids: string[];
  summary: { completed: number; accepted: number; declined: number; pending: number; decision?: 'continue' | 'reframe' | 'stop' };
};
export function normalizedStatement(text: unknown): string | null;
export function distinctOrigins(items: readonly object[]): number;
export function publicationWindows<T extends object>(items: readonly T[], now: number): {
  dated: T[]; annual: T[]; windows: [number, number][];
};
