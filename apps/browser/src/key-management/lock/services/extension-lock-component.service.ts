import { combineLatest, defer, switchMap, map, Observable } from "rxjs";

import { UserDecryptionOptionsServiceAbstraction } from "@bitwarden/auth/common";
import { FeatureFlag } from "@bitwarden/common/enums/feature-flag.enum";
import { PinServiceAbstraction } from "@bitwarden/common/key-management/pin/pin.service.abstraction";
import { SharedUnlockSettingsService } from "@bitwarden/common/key-management/shared-unlock";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import {
  BiometricsService,
  BiometricsStatus,
  BiometricStateService,
} from "@bitwarden/key-management";
import {
  LockComponentService,
  UnlockOptions,
  WebAuthnPrfUnlockService,
} from "@bitwarden/key-management-ui";

import { AuthPopoutType, PREFER_TINYTOUCH_PARAM } from "../../../auth/constants/auth-popout";
import { BrowserApi } from "../../../platform/browser/browser-api";
import BrowserPopupUtils from "../../../platform/browser/browser-popup-utils";
// FIXME (PM-22628): Popup imports are forbidden in background
// eslint-disable-next-line no-restricted-imports
import { BrowserRouterService } from "../../../platform/popup/services/browser-router.service";

import { VaultPopoutType } from "../../../vault/popup/utils/vault-popout-window";

import { TinyTouchUnlockService } from "./tinytouch-unlock.service";

export class ExtensionLockComponentService implements LockComponentService {
  constructor(
    private readonly userDecryptionOptionsService: UserDecryptionOptionsServiceAbstraction,
    private readonly biometricsService: BiometricsService,
    private readonly pinService: PinServiceAbstraction,
    private readonly biometricStateService: BiometricStateService,
    private readonly routerService: BrowserRouterService,
    private readonly webAuthnPrfUnlockService: WebAuthnPrfUnlockService,
    private readonly sharedUnlockSettingsService: SharedUnlockSettingsService,
    private readonly configService: ConfigService,
    private readonly tinyTouchUnlockService: TinyTouchUnlockService,
  ) {}

  getPreviousUrl(): string | null {
    return this.routerService.getPreviousUrl() ?? null;
  }

  async hasLocalSecurityKeyBinding(userId: UserId): Promise<boolean> {
    return !!(await this.tinyTouchUnlockService.getBinding(userId));
  }

  async getAutomaticSecurityKeyUnlock(
    userId: UserId,
    userInitiated = false,
  ): Promise<((signal: AbortSignal, onTouchReady: () => void) => Promise<UserKey>) | null> {
    const { window } = global;
    const query = new URLSearchParams(window.location.search);
    const autofillPopout =
      BrowserPopupUtils.inSingleActionPopout(window, AuthPopoutType.unlockExtension) &&
      query.get(PREFER_TINYTOUCH_PARAM) === "true";
    // The FIDO2 guard carries the original route parameters through the redirect to /lock.
    const sessionId = new URLSearchParams(window.location.hash.split("?")[1]).get("sessionId");
    const passkeyPopout =
      !!sessionId &&
      query.get("uilocation") === "popout" &&
      query.get("singleActionPopout") === `${VaultPopoutType.fido2Popout}_${sessionId}`;
    if (
      !userInitiated &&
      !passkeyPopout &&
      !autofillPopout &&
      !BrowserApi.getExtensionViews({ type: "popup" }).includes(window)
    ) {
      return null;
    }

    const binding = await this.tinyTouchUnlockService.getBinding(userId);
    return binding
      ? (signal, onTouchReady) =>
          this.tinyTouchUnlockService.unlock(userId, binding.bindingId, signal, onTouchReady)
      : null;
  }

  async popOutBrowserExtension(): Promise<void> {
    if (!BrowserPopupUtils.inPopout(global.window) && !BrowserPopupUtils.inSidebar(global.window)) {
      await BrowserPopupUtils.openCurrentPagePopout(global.window);
    }
  }

  closeBrowserExtensionPopout(): void {
    if (BrowserPopupUtils.inPopout(global.window)) {
      BrowserApi.closePopup(global.window);
    }
  }

  async isWindowVisible(): Promise<boolean> {
    throw new Error("Method not implemented.");
  }

  getBiometricsUnlockBtnText(): string {
    return "unlockWithBiometrics";
  }

  getAvailableUnlockOptions$(userId: UserId): Observable<UnlockOptions> {
    return combineLatest([
      combineLatest([
        this.configService.getFeatureFlag$(FeatureFlag.SharedUnlockPart2),
        this.sharedUnlockSettingsService.allowSharingUnlockStateWithDesktop$(userId),
        this.sharedUnlockSettingsService.unlockSharingDisabled$(userId),
        // Check biometricUnlockEnabled$ first to avoid background native messaging & IPC calls when biometrics is disabled.
        this.biometricStateService.biometricUnlockEnabled$(userId),
      ]).pipe(
        switchMap(
          async ([
            sharedUnlockFeatureEnabled,
            allowSharingWithDesktop,
            unlockSharingDisabled,
            biometricUnlockEnabled,
          ]) =>
            biometricUnlockEnabled ||
            (sharedUnlockFeatureEnabled && allowSharingWithDesktop && !unlockSharingDisabled)
              ? await this.biometricsService.getBiometricsStatusForUser(userId)
              : BiometricsStatus.NotEnabledLocally,
        ),
      ),
      this.userDecryptionOptionsService.userDecryptionOptionsById$(userId),
      defer(() => this.pinService.isPinDecryptionAvailable(userId)),
      defer(async () => {
        const available = await this.webAuthnPrfUnlockService.isPrfUnlockAvailable(userId);
        return { available };
      }),
    ]).pipe(
      map(([biometricsStatus, userDecryptionOptions, pinDecryptionAvailable, prfUnlockInfo]) => {
        const unlockOpts: UnlockOptions = {
          masterPassword: {
            enabled: userDecryptionOptions?.hasMasterPassword,
          },
          pin: {
            enabled: pinDecryptionAvailable,
          },
          biometrics: {
            enabled: biometricsStatus === BiometricsStatus.Available,
            biometricsStatus: biometricsStatus,
          },
          prf: {
            enabled: prfUnlockInfo.available,
          },
        };
        return unlockOpts;
      }),
    );
  }
}
