import { webcrypto } from "node:crypto";

import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { USER_KEY_ID } from "@bitwarden/common/key-management/state-definitions";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import { KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { SymmetricCryptoKey } from "@bitwarden/legacy-crypto";
import { StateProvider } from "@bitwarden/state";

import {
  TinyTouchNativeMessagingError,
  TinyTouchNativeMessagingTransport,
} from "../../../platform/ipc/transports/tinytouch-native-messaging.transport";

import { TinyTouchUnlockService } from "./tinytouch-unlock.service";

describe("TinyTouchUnlockService", () => {
  const userId = "430f7443-7123-4fca-bdfd-ff49e56fffcf" as UserId;
  const otherUserId = "1a8f080d-8f70-4fa1-b529-0672112c0a83" as UserId;
  const wrappingKey = Buffer.alloc(32, 7).toString("base64");
  const userKey = new SymmetricCryptoKey(new Uint8Array(64).fill(3)) as UserKey;
  const stored = new Map<string, unknown>();
  const transport = mock<TinyTouchNativeMessagingTransport>();
  const state = mock<StateProvider>();
  const keys = mock<KeyService>();
  const service = new TinyTouchUnlockService(state, keys, transport);
  const signal = new AbortController().signal;
  const cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;

  beforeAll(() => {
    Object.defineProperty(globalThis, "crypto", { configurable: true, value: webcrypto });
  });

  afterAll(() => {
    Object.defineProperty(globalThis, "crypto", cryptoDescriptor);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    stored.clear();
    keys.userKey$.mockReturnValue(of(userKey));
    keys.hasUserKey.mockResolvedValue(true);
    state.getUserState$.mockImplementation((definition, id) =>
      of(stored.get(`${definition.key}:${id}`)),
    );
    state.setUserState.mockImplementation(async (definition, value, id) => {
      stored.set(`${definition.key}:${id}`, value);
      return [id!, value];
    });
    transport.request.mockResolvedValue({ version: 1, requestId: "fake", ok: true, wrappingKey });
  });

  it("stores only the wrapped user key and restores it after the paired host responds", async () => {
    await service.configure(userId, signal);
    const binding = (await service.getBinding(userId))!;
    expect(JSON.stringify(binding)).not.toContain(userKey.toBase64());
    expect(JSON.stringify(binding)).not.toContain(wrappingKey);

    keys.userKey$.mockReturnValue(of(null));
    const unlocked = await service.unlock(userId, binding.bindingId, signal);
    expect(unlocked.toBase64()).toEqual(userKey.toBase64());

    await service.remove(userId);
    await expect(service.unlock(userId, binding.bindingId, signal)).rejects.toThrow(
      "no longer valid",
    );
  });

  it("keeps the host error code so the lock screen can ask for the finger again", async () => {
    await service.configure(userId, signal);
    const binding = (await service.getBinding(userId))!;
    transport.request.mockRejectedValueOnce(new TinyTouchNativeMessagingError("touchRejected"));

    await expect(service.unlock(userId, binding.bindingId, signal)).rejects.toMatchObject({
      code: "touchRejected",
    });
  });

  it("refuses a copied binding in another account even if the host returns the same key", async () => {
    await service.configure(userId, signal);
    const binding = (await service.getBinding(userId))!;
    stored.set(`tinyTouchLocalBindingV1:${otherUserId}`, binding);

    await expect(service.unlock(otherUserId, binding.bindingId, signal)).rejects.toBeDefined();
  });

  it("never requests a key with an outdated account key ID", async () => {
    await service.configure(userId, signal);
    const binding = (await service.getBinding(userId))!;
    stored.set(`${USER_KEY_ID.key}:${userId}`, "rotated-key");
    transport.request.mockClear();

    await expect(service.unlock(userId, binding.bindingId, signal)).rejects.toThrow(
      "no longer valid",
    );
    expect(transport.request).not.toHaveBeenCalled();
  });
});
