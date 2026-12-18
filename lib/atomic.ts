import mongoose, { type ClientSession } from "mongoose";

/** Whether the connected MongoDB can run multi-document transactions (a
 *  replica set or a sharded cluster). A standalone server, which is what the
 *  Railway database is today, rejects them with "Transaction numbers are only
 *  allowed on a replica set member or mongos". Cached per process. */
let supported: Promise<boolean> | null = null;
export function transactionsSupported(): Promise<boolean> {
  if (!supported) {
    supported = (async () => {
      const db = mongoose.connection.db;
      if (!db) return false;
      const hello = await db.admin().command({ hello: 1 });
      return !!hello.setName || hello.msg === "isdbgrid";
    })().catch(() => {
      supported = null; // retry the probe next time
      return false;
    });
  }
  return supported;
}

/** Run `work` all-or-nothing. With transaction support it runs inside one;
 *  without it, `work` runs directly and `undo` reverses whatever it managed to
 *  write if it throws part-way. `undo` must be safe to run after a partial
 *  run; its own failure is logged, and the original error is rethrown. */
export async function runAtomic(
  work: (session?: ClientSession) => Promise<void>,
  undo: () => Promise<void>,
): Promise<void> {
  if (await transactionsSupported()) {
    await mongoose.connection.transaction(async (session) => work(session));
    return;
  }
  try {
    await work();
  } catch (err) {
    await undo().catch((e) => console.error("[atomic] undo failed", e));
    throw err;
  }
}
