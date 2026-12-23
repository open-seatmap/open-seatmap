// The longest task the browser tests of the 3D view's coming up allow, in
// milliseconds (`e2e/venue3d.spec.ts`). The rule is 50 ms, and it is measured
// on the reference machine and on real devices: a run of the browser tests
// where `CI` is unset, as on a maintainer's machine and before a push. GitHub's
// ubuntu-latest runner, of four virtual processors, draws WebGL with
// SwiftShader on its processor, where one program compile, a single call that
// cannot be split, took 51 to 136 ms: where `CI` is set, the tests hold a
// tripwire of 250 ms against a gross regression instead. docs/benchmark.md,
// "The 3D view in a browser", says so.

/** The rule, where `CI` is unset, and the tripwire, where it is set. */
export const LONG_TASK_MS = { rule: 50, ci: 250 } as const;

/** The longest task the tests allow under these variables: the rule where `CI` is unset, the tripwire where it is set, whatever it holds. */
export const longTaskLimit = (env: Readonly<Record<string, string | undefined>>): number => (env.CI === undefined ? LONG_TASK_MS.rule : LONG_TASK_MS.ci);
