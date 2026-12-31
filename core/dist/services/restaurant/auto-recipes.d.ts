import type { makeGuard } from './auto-budget';
type Guard = ReturnType<typeof makeGuard>;
type Operate = (action: string, payload: any) => Promise<any>;
export interface RecipeTrials {
    failed: number[][];
    matches: number[];
    known?: number[];
    requiredCount?: number;
    lastTrialAt?: number;
}
export declare function autoResearchRecipes(snapshot: any, auto: any, guard: Guard, operate: Operate): Promise<{
    changed: boolean;
    detail: string;
}>;
export {};
//# sourceMappingURL=auto-recipes.d.ts.map