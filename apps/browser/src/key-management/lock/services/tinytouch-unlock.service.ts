import { firstValueFrom } from "rxjs";

import { USER_KEY_ID } from "@bitwarden/common/key-management/state-definitions";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import { KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { SymmetricCryptoKey } from "@bitwarden/legacy-crypto";
import { CRYPTO_DISK, StateProvider, UserKeyDefinition } from "@bitwarden/state";

import { TinyTouchNativeMessagingTransport } from "../../../platform/ipc/transports/tinytouch-native-messaging.transport";

type Binding = {
  bindingId: string;
  keyId: string | null;
  iv: string;
  wrappedKey: string;
};

const TINYTOUCH_BINDING = new UserKeyDefinition<Binding>(CRYPTO_DISK, "tinyTouchLocalBindingV1", {
  deserializer: (value) => value,
  clearOn: ["logout"],
});

export class TinyTouchUnlockService {
  constructor(
    private readonly stateProvider: StateProvider,
    private readonly keyService: KeyService,
    private readonly transport: TinyTouchNativeMessagingTransport,
  ) {}

  async checkHost(signal: AbortSignal): Promise<void> {
    await this.transport.request({ operation: "status" }, signal);
  }

  async configure(userId: UserId, signal: AbortSignal, onTouchReady?: () => void): Promise<void> {
    if (await this.getBinding(userId)) {
      throw new Error("tinyTouch is already configured for this account");
    }
    const userKey = await firstValueFrom(this.keyService.userKey$(userId));
    if (!userKey) {
      throw new Error("The vault must be unlocked to set up tinyTouch");
    }
    const keyId = await this.getKeyId(userId);
    const bindingId = crypto.randomUUID();
    try {
      const { wrappingKey } = await this.transport.request(
        { operation: "enroll", userId, bindingId },
        signal,
        onTouchReady,
      );
      const key = await this.importWrappingKey(wrappingKey);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const plaintext = Utils.fromB64ToArray(userKey.toBase64());
      try {
        const ciphertext = await crypto.subtle.encrypt(
          { name: "AES-GCM", iv, additionalData: this.bindingContext(userId, bindingId, keyId) },
          key,
          plaintext,
        );
        signal.throwIfAborted();
        if (
          (await this.getKeyId(userId)) !== keyId ||
          !(await this.keyService.hasUserKey(userId))
        ) {
          throw new Error("The vault changed while setting up tinyTouch");
        }
        signal.throwIfAborted();
        await this.stateProvider.setUserState(
          TINYTOUCH_BINDING,
          {
            bindingId,
            keyId,
            iv: Utils.fromBufferToB64(iv),
            wrappedKey: Utils.fromBufferToB64(new Uint8Array(ciphertext)),
          },
          userId,
        );
      } finally {
        plaintext.fill(0);
      }
    } catch (error) {
      // Enrollment may have reached the host even if the port was closed before its reply.
      await this.removeHostBinding(userId, bindingId);
      throw error;
    }
  }

  async remove(userId: UserId): Promise<void> {
    const binding = await this.getBinding(userId);
    await this.stateProvider.setUserState(TINYTOUCH_BINDING, null, userId);
    if (binding) {
      await this.removeHostBinding(userId, binding.bindingId);
    }
  }

  getBinding(userId: UserId): Promise<Binding | null> {
    return firstValueFrom(this.stateProvider.getUserState$(TINYTOUCH_BINDING, userId));
  }

  async unlock(
    userId: UserId,
    bindingId: string,
    signal: AbortSignal,
    onTouchReady?: () => void,
  ): Promise<UserKey> {
    const binding = await this.getBinding(userId);
    if (binding?.bindingId !== bindingId || binding.keyId !== (await this.getKeyId(userId))) {
      throw new Error("The tinyTouch binding is no longer valid for this account");
    }
    const { wrappingKey } = await this.transport.request(
      { operation: "unlock", userId, bindingId },
      signal,
      onTouchReady,
    );
    const key = await this.importWrappingKey(wrappingKey);
    if (
      (await this.getBinding(userId))?.bindingId !== bindingId ||
      (await this.getKeyId(userId)) !== binding.keyId
    ) {
      throw new Error("The tinyTouch binding changed while unlocking");
    }
    const plaintext = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: Utils.fromB64ToArray(binding.iv),
          additionalData: this.bindingContext(userId, bindingId, binding.keyId),
        },
        key,
        Utils.fromB64ToArray(binding.wrappedKey),
      ),
    );
    try {
      signal.throwIfAborted();
      return new SymmetricCryptoKey(new Uint8Array(plaintext)) as UserKey;
    } finally {
      plaintext.fill(0);
    }
  }

  private async getKeyId(userId: UserId): Promise<string | null> {
    return (await firstValueFrom(this.stateProvider.getUserState$(USER_KEY_ID, userId))) ?? null;
  }

  private bindingContext(userId: UserId, bindingId: string, keyId: string | null) {
    return new TextEncoder().encode(
      JSON.stringify(["tinytouch-bitwarden-v1", userId, bindingId, keyId]),
    );
  }

  private async importWrappingKey(wrappingKey: string | undefined): Promise<CryptoKey> {
    const bytes = Utils.fromB64ToArray(wrappingKey ?? "");
    try {
      if (bytes.byteLength !== 32) {
        throw new Error("Invalid tinyTouch wrapping key");
      }
      return await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
    } finally {
      bytes.fill(0);
    }
  }

  private async removeHostBinding(userId: UserId, bindingId: string): Promise<void> {
    try {
      await this.transport.request(
        { operation: "remove", userId, bindingId },
        AbortSignal.timeout(2_000),
      );
    } catch {
      // With the local envelope removed, a disconnected host cannot unlock this vault.
    }
  }
}
