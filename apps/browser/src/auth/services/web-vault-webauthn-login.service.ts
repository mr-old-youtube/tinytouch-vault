import { firstValueFrom } from "rxjs";

import { LoginStrategyServiceAbstraction } from "@bitwarden/auth/common";
import { WebAuthnLoginApiServiceAbstraction } from "@bitwarden/common/auth/abstractions/webauthn/webauthn-login-api.service.abstraction";
import { WebAuthnLoginPrfKeyServiceAbstraction } from "@bitwarden/common/auth/abstractions/webauthn/webauthn-login-prf-key.service.abstraction";
import { WebAuthnLoginServiceAbstraction } from "@bitwarden/common/auth/abstractions/webauthn/webauthn-login.service.abstraction";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { WebAuthnLoginCredentialAssertionOptionsView } from "@bitwarden/common/auth/models/view/webauthn-login/webauthn-login-credential-assertion-options.view";
import { WebAuthnLoginCredentialAssertionView } from "@bitwarden/common/auth/models/view/webauthn-login/webauthn-login-credential-assertion.view";
import { WebAuthnLoginAssertionResponseRequest } from "@bitwarden/common/auth/services/webauthn-login/request/webauthn-login-assertion-response.request";
import { WebAuthnLoginService } from "@bitwarden/common/auth/services/webauthn-login/webauthn-login.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PrfKey } from "@bitwarden/common/types/key";

import {
  EncodedAssertion,
  EncodedCredentialRequest,
  encodeCredentialRequest,
  fromBase64Url,
  requestCredentialInWebVault,
} from "./web-vault-credential-request";

/** Store IDs of the official Bitwarden extension (Chrome Web Store, Edge Add-ons). */
const OFFICIAL_EXTENSION_IDS: readonly string[] = [
  "nngceckbapebfimnlniiiahkandclblb",
  "jbkfoedolllekgbhcbcoahefnbanhhlh",
];

export type WebVaultCredentialRequester = (
  webVaultUrl: string,
  request: EncodedCredentialRequest,
) => Promise<EncodedAssertion | null>;

/**
 * Passkey login for a build of the extension that does not carry an official Bitwarden extension
 * ID. The assertion is made in a web vault window so the server sees the web vault origin.
 * Fetching options and logging in are unchanged.
 */
export class WebVaultWebAuthnLoginService implements WebAuthnLoginServiceAbstraction {
  private readonly defaultService: WebAuthnLoginService;

  constructor(
    webAuthnLoginApiService: WebAuthnLoginApiServiceAbstraction,
    loginStrategyService: LoginStrategyServiceAbstraction,
    private readonly webAuthnLoginPrfKeyService: WebAuthnLoginPrfKeyServiceAbstraction,
    private readonly environmentService: EnvironmentService,
    private readonly i18nService: I18nService,
    window: Window,
    private readonly logService?: LogService,
    private readonly requestCredential: WebVaultCredentialRequester = requestCredentialInWebVault,
    private readonly extensionId: string | undefined = globalThis.chrome?.runtime?.id,
  ) {
    this.defaultService = new WebAuthnLoginService(
      webAuthnLoginApiService,
      loginStrategyService,
      webAuthnLoginPrfKeyService,
      window,
      logService,
    );
  }

  getCredentialAssertionOptions(): Promise<WebAuthnLoginCredentialAssertionOptionsView> {
    return this.defaultService.getCredentialAssertionOptions();
  }

  logIn(assertion: WebAuthnLoginCredentialAssertionView): Promise<AuthResult> {
    return this.defaultService.logIn(assertion);
  }

  async assertCredential(
    credentialAssertionOptions: WebAuthnLoginCredentialAssertionOptionsView,
  ): Promise<WebAuthnLoginCredentialAssertionView | undefined> {
    // The server already accepts the official extension origin, so keep the stock flow there.
    if (this.extensionId != null && OFFICIAL_EXTENSION_IDS.includes(this.extensionId)) {
      return this.defaultService.assertCredential(credentialAssertionOptions);
    }

    try {
      const environment = await firstValueFrom(this.environmentService.environment$);
      const prfSalt = await this.webAuthnLoginPrfKeyService.getLoginWithPrfSalt();
      const request = encodeCredentialRequest(
        credentialAssertionOptions.options,
        prfSalt,
        this.i18nService.t("awaitingSecurityKeyInteraction"),
      );
      const assertion = await this.requestCredential(environment.getWebVaultUrl(), request);
      if (assertion == null) {
        return undefined;
      }

      let prfKey: PrfKey | undefined;
      if (assertion.prf != null) {
        prfKey = await this.webAuthnLoginPrfKeyService.createSymmetricKeyFromPrf(
          fromBase64Url(assertion.prf).buffer as ArrayBuffer,
        );
      }

      // Build the request from encoded values. PRF output stays on the client.
      const deviceResponse = WebAuthnLoginAssertionResponseRequest.fromJSON({
        id: assertion.id,
        rawId: assertion.rawId,
        type: assertion.type,
        extensions: {},
        response: {
          authenticatorData: assertion.authenticatorData,
          signature: assertion.signature,
          clientDataJSON: assertion.clientDataJSON,
          userHandle: assertion.userHandle ?? "",
        },
      });

      return new WebAuthnLoginCredentialAssertionView(
        credentialAssertionOptions.token,
        deviceResponse,
        prfKey,
      );
    } catch (error) {
      this.logService?.error(error);
      return undefined;
    }
  }
}
