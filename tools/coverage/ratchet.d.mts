type Missed = Record<"lines" | "functions" | "branches", { total: number; uncovered: number }>;
export type Summary = Record<string, { all: Missed; unit: Missed }>;
export declare const SLACK: number;
export declare function worse(before: Summary, now: Summary): string[];
