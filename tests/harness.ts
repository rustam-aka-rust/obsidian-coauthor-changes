// Крошечный харнесс, как в Logbook, но с асинхронными тестами: SHA-256 в
// ядре считается через crypto.subtle.

type TestFn = () => void | Promise<void>;

const tests: { name: string; fn: TestFn }[] = [];

export function test(name: string, fn: TestFn) {
  tests.push({ name, fn });
}

export function eq(actual: unknown, expected: unknown, what = "") {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${what || "значение"}\n  ожидал: ${b}\n  получил: ${a}`);
}

export function ok(cond: unknown, what: string) {
  if (!cond) throw new Error(what);
}

export async function run(): Promise<number> {
  const failures: string[] = [];
  for (const { name, fn } of tests) {
    try {
      await fn();
    } catch (e) {
      failures.push(`${name}: ${(e as Error).message}`);
    }
  }
  for (const failure of failures) console.error(`✗ ${failure}\n`);
  console.log(`${tests.length - failures.length}/${tests.length} тестов зелёные`);
  return failures.length ? 1 : 0;
}
