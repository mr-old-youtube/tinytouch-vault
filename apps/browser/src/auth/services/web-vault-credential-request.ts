/**
 * Runs a WebAuthn assertion inside a web vault page instead of the extension page.
 *
 * The Bitwarden server accepts passkey login assertions whose client data origin is the web vault
 * or an official Bitwarden extension. A build of the extension with its own ID would otherwise be
 * rejected, so the assertion is made in a small window showing the web vault, where the origin is
 * the web vault origin. Only the challenge, allowed credentials and PRF salt go into the page;
 * the assertion and PRF output come back to the extension and are never stored in the page.
 */

import { BrowserApi } from "../../platform/browser/browser-api";

/** Base64url strings so the request can cross `chrome.scripting.executeScript`. */
export interface EncodedCredentialRequest {
  challenge: string;
  rpId?: string;
  timeout?: number;
  userVerification?: UserVerificationRequirement;
  allowCredentials: { id: string; type: string; transports?: string[] }[];
  prfSalt?: string;
  prompt: string;
}

export interface EncodedAssertion {
  id: string;
  rawId: string;
  type: string;
  authenticatorData: string;
  clientDataJSON: string;
  signature: string;
  userHandle: string | null;
  prf: string | null;
}

export type EncodedAssertionResult = { assertion: EncodedAssertion } | { error: string };

const CONNECTOR_PAGE = "webauthn-connector.html";
const PAGE_LOAD_TIMEOUT_MS = 20_000;
const WINDOW_WIDTH = 440;
const WINDOW_HEIGHT = 300;

export function toBase64Url(data: ArrayBuffer | ArrayBufferView): string {
  const bytes =
    data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "===".slice((base64.length + 3) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeCredentialRequest(
  options: PublicKeyCredentialRequestOptions,
  prfSalt: ArrayBuffer | ArrayBufferView | undefined,
  prompt: string,
): EncodedCredentialRequest {
  return {
    challenge: toBase64Url(options.challenge as ArrayBuffer | ArrayBufferView),
    rpId: options.rpId,
    timeout: options.timeout,
    userVerification: options.userVerification,
    allowCredentials: (options.allowCredentials ?? []).map((credential) => ({
      id: toBase64Url(credential.id as ArrayBuffer | ArrayBufferView),
      type: credential.type,
      transports: credential.transports as string[] | undefined,
    })),
    prfSalt: prfSalt == null ? undefined : toBase64Url(prfSalt),
    prompt,
  };
}

/**
 * Injected into the web vault page. It is serialized with `Function.prototype.toString`, so it
 * must stay self-contained: no imports, no outer helpers, and no `async`/`await`, which this
 * project's ES2016 target compiles into an outer `__awaiter` helper.
 */
export function assertInPage(request: EncodedCredentialRequest): Promise<EncodedAssertionResult> {
  function decode(value: string): Uint8Array<ArrayBuffer> {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64 + "===".slice((base64.length + 3) % 4));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  function encode(data: ArrayBuffer | null | undefined): string | null {
    if (data == null) {
      return null;
    }
    const bytes = new Uint8Array(data);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  // Replace the connector page's own content, which expects query parameters this flow omits.
  const message = document.createElement("p");
  message.textContent = request.prompt;
  message.style.cssText =
    "font: 16px -apple-system, BlinkMacSystemFont, sans-serif; margin: 40px 24px; text-align: center;";
  document.body.replaceChildren(message);

  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge: decode(request.challenge),
    rpId: request.rpId,
    timeout: request.timeout,
    userVerification: request.userVerification,
    allowCredentials: request.allowCredentials.map((credential) => ({
      id: decode(credential.id),
      type: credential.type as PublicKeyCredentialType,
      transports: credential.transports as AuthenticatorTransport[] | undefined,
    })),
  };
  if (request.prfSalt) {
    (publicKey as any).extensions = { prf: { eval: { first: decode(request.prfSalt) } } };
  }

  return navigator.credentials.get({ publicKey }).then(
    (credential): EncodedAssertionResult => {
      if (credential == null || credential.type !== "public-key") {
        return { error: "noCredential" };
      }
      const publicKeyCredential = credential as PublicKeyCredential;
      const response = publicKeyCredential.response as AuthenticatorAssertionResponse;
      const results = publicKeyCredential.getClientExtensionResults() as any;
      const prf = results && results.prf && results.prf.results ? results.prf.results.first : null;
      return {
        assertion: {
          id: publicKeyCredential.id,
          rawId: encode(publicKeyCredential.rawId) as string,
          type: publicKeyCredential.type,
          authenticatorData: encode(response.authenticatorData) as string,
          clientDataJSON: encode(response.clientDataJSON) as string,
          signature: encode(response.signature) as string,
          userHandle: encode(response.userHandle),
          prf: encode(prf),
        },
      };
    },
    (error: unknown) => ({
      error: error instanceof Error ? error.name : "unknownError",
    }),
  );
}

/**
 * Resolves once the tab has finished loading a page from `origin`. A new window first reports a
 * complete `about:blank` tab, so the URL has to be checked as well as the status.
 */
function waitForTabLoad(tabId: number, origin: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const isLoaded = (tab: chrome.tabs.Tab) =>
      tab.status === "complete" && tab.url != null && tab.url.startsWith(origin + "/");
    const timer = setTimeout(() => {
      BrowserApi.removeListener(chrome.tabs.onUpdated, onUpdated);
      reject(new Error("The web vault page did not load."));
    }, PAGE_LOAD_TIMEOUT_MS);
    const finish = () => {
      clearTimeout(timer);
      BrowserApi.removeListener(chrome.tabs.onUpdated, onUpdated);
      resolve();
    };
    const onUpdated = (updatedTabId: number, _change: unknown, tab: chrome.tabs.Tab) => {
      if (updatedTabId === tabId && isLoaded(tab)) {
        finish();
      }
    };
    BrowserApi.addListener(chrome.tabs.onUpdated, onUpdated);
    chrome.tabs.get(tabId).then((tab) => {
      if (isLoaded(tab)) {
        finish();
      }
    }, reject);
  });
}

/**
 * Opens the web vault in a small window, asks for the passkey there and closes the window.
 * Returns `null` when the person cancels, closes the window or the page cannot load.
 */
export async function requestCredentialInWebVault(
  webVaultUrl: string,
  request: EncodedCredentialRequest,
): Promise<EncodedAssertion | null> {
  const pageUrl = new URL(CONNECTOR_PAGE, webVaultUrl.replace(/\/?$/, "/")).toString();
  const createdWindow = await chrome.windows.create({
    url: pageUrl,
    type: "popup",
    focused: true,
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
  });
  const tabId = createdWindow?.tabs?.[0]?.id;
  try {
    if (tabId == null) {
      return null;
    }
    await waitForTabLoad(tabId, new URL(pageUrl).origin);
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: assertInPage,
      args: [request],
    });
    const result = injection?.result as EncodedAssertionResult | undefined;
    return result != null && "assertion" in result ? result.assertion : null;
  } catch {
    return null;
  } finally {
    if (createdWindow?.id != null) {
      await chrome.windows.remove(createdWindow.id).catch((): void => undefined);
    }
  }
}
