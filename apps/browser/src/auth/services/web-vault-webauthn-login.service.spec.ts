import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { LoginStrategyServiceAbstraction } from "@bitwarden/auth/common";
import { WebAuthnLoginApiServiceAbstraction } from "@bitwarden/common/auth/abstractions/webauthn/webauthn-login-api.service.abstraction";
import { WebAuthnLoginPrfKeyServiceAbstraction } from "@bitwarden/common/auth/abstractions/webauthn/webauthn-login-prf-key.service.abstraction";
import { WebAuthnLoginCredentialAssertionOptionsView } from "@bitwarden/common/auth/models/view/webauthn-login/webauthn-login-credential-assertion-options.view";
import { WebAuthnLoginService } from "@bitwarden/common/auth/services/webauthn-login/webauthn-login.service";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PrfKey } from "@bitwarden/common/types/key";

import {
  assertInPage,
  EncodedAssertion,
  encodeCredentialRequest,
  fromBase64Url,
  toBase64Url,
} from "./web-vault-credential-request";
import {
  WebVaultCredentialRequester,
  WebVaultWebAuthnLoginService,
} from "./web-vault-webauthn-login.service";

describe("WebVaultWebAuthnLoginService", () => {
  const webVaultUrl = "https://vault.bitwarden.com";
  const challenge = new Uint8Array([1, 2, 3, 250, 251]);
  const allowedId = new Uint8Array([9, 8, 7]);
  const prfSalt = new Uint8Array(32).fill(7);
  const assertion: EncodedAssertion = {
    id: "credential-id",
    rawId: "cmF3",
    type: "public-key",
    authenticatorData: "YXV0aA",
    clientDataJSON: "Y2xpZW50",
    signature: "c2ln",
    userHandle: "dXNlcg",
    prf: toBase64Url(new Uint8Array(32).fill(5)),
  };

  let prfKeyService: MockProxy<WebAuthnLoginPrfKeyServiceAbstraction>;
  let environmentService: MockProxy<EnvironmentService>;
  let requester: jest.MockedFunction<WebVaultCredentialRequester>;
  let options: WebAuthnLoginCredentialAssertionOptionsView;

  function createService(extensionId?: string) {
    return new WebVaultWebAuthnLoginService(
      mock<WebAuthnLoginApiServiceAbstraction>(),
      mock<LoginStrategyServiceAbstraction>(),
      prfKeyService,
      environmentService,
      mock<I18nService>({ t: (key: string) => key }),
      window,
      undefined,
      requester,
      extensionId,
    );
  }

  beforeEach(() => {
    prfKeyService = mock<WebAuthnLoginPrfKeyServiceAbstraction>();
    prfKeyService.getLoginWithPrfSalt.mockResolvedValue(prfSalt);
    prfKeyService.createSymmetricKeyFromPrf.mockResolvedValue({} as PrfKey);
    environmentService = mock<EnvironmentService>();
    environmentService.environment$ = new BehaviorSubject(
      mock<Environment>({ getWebVaultUrl: () => webVaultUrl }),
    );
    requester = jest.fn();
    options = new WebAuthnLoginCredentialAssertionOptionsView(
      {
        challenge,
        rpId: "bitwarden.com",
        userVerification: "required",
        allowCredentials: [{ id: allowedId, type: "public-key" }],
      } as PublicKeyCredentialRequestOptions as unknown as ConstructorParameters<
        typeof WebAuthnLoginCredentialAssertionOptionsView
      >[0],
      "options-token",
    );
  });

  it("asks for the passkey in the web vault and keeps PRF output on the client", async () => {
    requester.mockResolvedValue(assertion);

    const result = await createService("anjmjpdkjchhmkcepgcgjmmbkjlhehmm").assertCredential(
      options,
    );

    const [url, request] = requester.mock.calls[0];
    expect(url).toBe(webVaultUrl);
    expect(fromBase64Url(request.challenge)).toEqual(challenge);
    expect(fromBase64Url(request.allowCredentials[0].id)).toEqual(allowedId);
    expect(fromBase64Url(request.prfSalt)).toEqual(prfSalt);
    expect(request.rpId).toBe("bitwarden.com");

    expect(result.token).toBe("options-token");
    expect(result.deviceResponse).toMatchObject({
      id: "credential-id",
      rawId: "cmF3",
      type: "public-key",
      extensions: {},
      response: {
        authenticatorData: "YXV0aA",
        clientDataJSON: "Y2xpZW50",
        signature: "c2ln",
        userHandle: "dXNlcg",
      },
    });
    expect(JSON.stringify(result.deviceResponse)).not.toContain(assertion.prf);
    const prfOutput = prfKeyService.createSymmetricKeyFromPrf.mock.calls[0][0];
    expect(new Uint8Array(prfOutput)).toEqual(new Uint8Array(32).fill(5));
    expect(result.prfKey).toBeDefined();
  });

  it("returns no assertion when the window is closed or the passkey is cancelled", async () => {
    requester.mockResolvedValue(null);

    await expect(
      createService("anjmjpdkjchhmkcepgcgjmmbkjlhehmm").assertCredential(options),
    ).resolves.toBeUndefined();
  });

  it("logs in without a PRF key when the authenticator returns no PRF output", async () => {
    requester.mockResolvedValue({ ...assertion, prf: null });

    const result = await createService("anjmjpdkjchhmkcepgcgjmmbkjlhehmm").assertCredential(
      options,
    );

    expect(result.prfKey).toBeUndefined();
    expect(prfKeyService.createSymmetricKeyFromPrf).not.toHaveBeenCalled();
  });

  it("keeps the stock passkey flow for the official extension ID", async () => {
    const stock = jest
      .spyOn(WebAuthnLoginService.prototype, "assertCredential")
      .mockResolvedValue(undefined);

    await createService("nngceckbapebfimnlniiiahkandclblb").assertCredential(options);

    expect(stock).toHaveBeenCalledWith(options);
    expect(requester).not.toHaveBeenCalled();
    stock.mockRestore();
  });
});

describe("assertInPage", () => {
  const originalCredentials = navigator.credentials;

  afterEach(() => {
    Object.defineProperty(navigator, "credentials", {
      value: originalCredentials,
      configurable: true,
    });
  });

  it("stays self-contained so it can be injected into the web vault page", () => {
    const source = assertInPage.toString();
    expect(source).not.toMatch(/__awaiter|__generator|tslib|_web_vault_credential_request/);
  });

  it("decodes the request and encodes the assertion with PRF output", async () => {
    const bytes = (values: number[]) => new Uint8Array(values).buffer;
    const credential = {
      id: "id",
      type: "public-key",
      rawId: bytes([1]),
      response: {
        authenticatorData: bytes([2]),
        clientDataJSON: bytes([3]),
        signature: bytes([4]),
        userHandle: bytes([5]),
      },
      getClientExtensionResults: () => ({ prf: { results: { first: bytes([6, 6]) } } }),
    };
    const get = jest.fn().mockResolvedValue(credential);
    Object.defineProperty(navigator, "credentials", { value: { get }, configurable: true });

    const request = encodeCredentialRequest(
      {
        challenge: new Uint8Array([10, 11]),
        rpId: "bitwarden.com",
        allowCredentials: [{ id: new Uint8Array([12]), type: "public-key" }],
      },
      new Uint8Array([13]),
      "Touch your security key",
    );
    const result = await assertInPage(request);

    const publicKey = get.mock.calls[0][0].publicKey;
    expect(new Uint8Array(publicKey.challenge)).toEqual(new Uint8Array([10, 11]));
    expect(new Uint8Array(publicKey.allowCredentials[0].id)).toEqual(new Uint8Array([12]));
    expect(new Uint8Array(publicKey.extensions.prf.eval.first)).toEqual(new Uint8Array([13]));
    expect(document.body.textContent).toBe("Touch your security key");
    expect(result).toEqual({
      assertion: {
        id: "id",
        rawId: toBase64Url(new Uint8Array([1])),
        type: "public-key",
        authenticatorData: toBase64Url(new Uint8Array([2])),
        clientDataJSON: toBase64Url(new Uint8Array([3])),
        signature: toBase64Url(new Uint8Array([4])),
        userHandle: toBase64Url(new Uint8Array([5])),
        prf: toBase64Url(new Uint8Array([6, 6])),
      },
    });
  });

  it("reports a cancelled passkey prompt as an error name only", async () => {
    const error = new Error("The operation either timed out or was not allowed.");
    error.name = "NotAllowedError";
    Object.defineProperty(navigator, "credentials", {
      value: { get: jest.fn().mockRejectedValue(error) },
      configurable: true,
    });

    await expect(
      assertInPage({ challenge: "AQ", allowCredentials: [], prompt: "" }),
    ).resolves.toEqual({ error: "NotAllowedError" });
  });
});
