import { AsyncLocalStorage } from "node:async_hooks";

export interface CallerIdentity {
  userId: string;
  email: string;
  orgId: string;
  orgName: string;
  role: string;
}

const callerStorage = new AsyncLocalStorage<CallerIdentity>();

export function runWithCaller<T>(
  caller: CallerIdentity,
  fn: () => T,
): T {
  return callerStorage.run(caller, fn);
}

export function getCaller(): CallerIdentity {
  const caller = callerStorage.getStore();
  if (!caller) {
    throw new Error("Unauthorized: missing verified caller identity.");
  }
  return caller;
}
