import assert from "node:assert/strict";
import { test } from "node:test";
import { counterPath, documentLedger, readWindow, type CounterDb, type CounterDoc, type CounterRef, type CounterTx } from "./ledger.js";
import { advanceAdmission, allowRoomAdmission, type AdmissionChecker, type AdmissionLedger, type AdmissionWindow } from "./limit.js";

const HOUR = 60 * 60 * 1000;

test("a fresh window admits one and a full window stays put", () => {
  const opened = advanceAdmission(null, 1_000, HOUR, 2);
  assert.deepEqual(opened, { admit: true, used: 1, openedAt: 1_000 });
  const second = advanceAdmission({ used: 1, openedAt: 1_000 }, 1_500, HOUR, 2);
  assert.deepEqual(second, { admit: true, used: 2, openedAt: 1_000 });
  const refused = advanceAdmission({ used: 2, openedAt: 1_000 }, 1_800, HOUR, 2);
  assert.deepEqual(refused, { admit: false, used: 2, openedAt: 1_000 });
});

test("the window starts over after it elapses, and when the clock moves backwards", () => {
  const current: AdmissionWindow = { used: 2, openedAt: 1_000 };
  assert.equal(advanceAdmission(current, 1_000 + HOUR, HOUR, 2).admit, true);
  assert.equal(advanceAdmission(current, 1_000 + HOUR, HOUR, 2).openedAt, 1_000 + HOUR);
  const rewound = advanceAdmission(current, 900, HOUR, 2);
  assert.deepEqual(rewound, { admit: true, used: 1, openedAt: 900 });
});

class MemoryDb implements CounterDb {
  readonly docs = new Map<string, Record<string, unknown>>();
  private chain: Promise<unknown> = Promise.resolve();

  doc(path: string): CounterRef {
    return {
      path,
      get: async () => this.snap(path),
    };
  }

  runTransaction<T>(fn: (tx: CounterTx) => Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      const tx: CounterTx = {
        get: async (ref) => this.snap(ref.path),
        set: (ref, data) => {
          this.docs.set(ref.path, { ...data });
        },
      };
      return fn(tx);
    });
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private snap(path: string): CounterDoc {
    const data = this.docs.get(path);
    return { exists: data !== undefined, data: () => (data ? { ...data } : undefined) };
  }
}

test("the document counter refuses without moving the window, and a broken counter starts over", async () => {
  const db = new MemoryDb();
  const ledger = documentLedger(db);
  const bucket = "room:owner";
  const step = (now: number) =>
    allowRoomAdmission({ ledger, bucket, budget: 1, windowMs: HOUR, now });

  assert.equal(await step(5_000), true);
  assert.equal(await step(5_100), false);
  const stored = db.docs.get(counterPath(bucket));
  assert.deepEqual(stored, { used: 1, openedAt: 5_000, bucket });

  db.docs.set(counterPath(bucket), { used: "many", openedAt: 5_000, bucket });
  assert.equal(readWindow({ used: "many", openedAt: 5_000 }), "invalid");
  assert.equal(await step(5_200), true);
  assert.deepEqual(db.docs.get(counterPath(bucket)), { used: 1, openedAt: 5_200, bucket });
});

test("a checker answer is final, and a checker failure uses the counter", async () => {
  let ledgerCalls = 0;
  const ledger: AdmissionLedger = {
    async apply(_bucket, decide) {
      ledgerCalls += 1;
      return decide(null).admit;
    },
  };
  const closed: AdmissionChecker = { async take() { return false; } };
  assert.equal(await allowRoomAdmission({ checker: closed, ledger, bucket: "bot:owner", budget: 5, windowMs: HOUR, now: 1 }), false);
  assert.equal(ledgerCalls, 0);

  const broken: AdmissionChecker = {
    async take() {
      throw new Error("checker down");
    },
  };
  assert.equal(await allowRoomAdmission({ checker: broken, ledger, bucket: "bot:owner", budget: 5, windowMs: HOUR, now: 1 }), true);
  assert.equal(ledgerCalls, 1);
});

test("with neither checker nor counter the attempt is allowed; a bad budget with a counter is refused", async () => {
  assert.equal(await allowRoomAdmission({ bucket: "room:owner", budget: 1, windowMs: HOUR, now: 1 }), true);
  assert.equal(await allowRoomAdmission({ bucket: "", budget: 1, windowMs: HOUR, now: 1 }), false);
  const ledger: AdmissionLedger = { async apply() { return true; } };
  assert.equal(await allowRoomAdmission({ ledger, bucket: "room:owner", budget: 0, windowMs: HOUR, now: 1 }), false);
  assert.equal(await allowRoomAdmission({ ledger, bucket: "room:owner", budget: 1, windowMs: 0, now: 1 }), false);
});
