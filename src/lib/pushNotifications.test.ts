import { describe, expect, it } from "vitest";
import { getStoredPushToken, setStoredPushToken } from "./pushNotifications";

function installMockLocalStorage() {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
    configurable: true,
  });
}

describe("pushNotifications token storage", () => {
  it("stores, reads, and clears the current device push token cleanly", () => {
    installMockLocalStorage();
    expect(getStoredPushToken()).toBeNull();
    setStoredPushToken("fcm-sample-token-1234567890");
    expect(getStoredPushToken()).toBe("fcm-sample-token-1234567890");
    setStoredPushToken(null);
    expect(getStoredPushToken()).toBeNull();
  });
});
