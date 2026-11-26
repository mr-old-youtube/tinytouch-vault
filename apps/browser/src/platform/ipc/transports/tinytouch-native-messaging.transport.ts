export const TINYTOUCH_NATIVE_HOST = "dev.tinytouch.bitwarden";

type Operation = "status" | "enroll" | "unlock" | "remove";
type Request =
  | { operation: "status" }
  | { operation: Exclude<Operation, "status">; userId: string; bindingId: string };

type Response = {
  version: 1;
  requestId: string;
  ok: boolean;
  error?: string;
  wrappingKey?: string;
};

type NativeFrame = Partial<Record<keyof Response | "event", unknown>>;

/**
 * Error codes the tinyTouch host may return (same list in the macOS and Windows apps). They are
 * passed through so callers can react, for example by asking for the finger again after
 * "touchRejected". Any other value becomes "rejected".
 */
const HOST_ERROR_CODES: ReadonlySet<string> = new Set([
  "busy",
  "canceled",
  "invalidRequest",
  "deviceUnavailable",
  "pairingRequired",
  "firmwareUnsupported",
  "touchRejected",
  "timeout",
  "bindingChanged",
  "storageUnavailable",
  "unauthorized",
  "appUnavailable",
]);

export class TinyTouchNativeMessagingError extends Error {
  constructor(readonly code: string) {
    super("tinyTouch native messaging request failed");
  }
}

export class TinyTouchNativeMessagingTransport {
  async request(
    request: Request,
    signal: AbortSignal,
    onTouchReady?: () => void,
  ): Promise<Response> {
    signal.throwIfAborted();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
    const requestId = crypto.randomUUID();
    const wantsTouchProgress =
      onTouchReady !== undefined &&
      (request.operation === "enroll" || request.operation === "unlock");
    return new Promise((resolve, reject) => {
      const port = chrome.runtime.connectNative(TINYTOUCH_NATIVE_HOST);
      let readyReported = false;
      let finished = false;

      function fail(code: string) {
        finish(() => reject(new TinyTouchNativeMessagingError(code)));
      }

      function finish(settle: () => void) {
        if (finished) {
          return;
        }
        finished = true;
        port.onMessage.removeListener(receive);
        port.onDisconnect.removeListener(disconnected);
        deadline.removeEventListener("abort", aborted);
        port.disconnect();
        settle();
      }

      function aborted() {
        fail(deadline.reason?.name === "TimeoutError" ? "timeout" : "canceled");
      }

      function disconnected() {
        // Chrome exposes this only during the disconnect callback. Its content is not user-facing.
        void chrome.runtime.lastError;
        fail("hostUnavailable");
      }

      function receive(message: NativeFrame) {
        if (finished || deadline.aborted) {
          return;
        }
        if (message?.version !== 1 || message.requestId !== requestId) {
          fail("invalidResponse");
        } else if (message.event === "touchReady") {
          if (
            !wantsTouchProgress ||
            readyReported ||
            message.ok !== undefined ||
            message.error !== undefined ||
            message.wrappingKey !== undefined
          ) {
            fail("invalidResponse");
            return;
          }
          readyReported = true;
          onTouchReady?.();
        } else if (message.event !== undefined || typeof message.ok !== "boolean") {
          fail("invalidResponse");
        } else if (!message.ok) {
          fail(
            typeof message.error === "string" && HOST_ERROR_CODES.has(message.error)
              ? message.error
              : "rejected",
          );
        } else if (
          (request.operation === "enroll" || request.operation === "unlock") &&
          (typeof message.wrappingKey !== "string" ||
            !/^[A-Za-z0-9+/]{43}=$/.test(message.wrappingKey))
        ) {
          fail("invalidResponse");
        } else {
          const wrappingKey =
            typeof message.wrappingKey === "string" ? message.wrappingKey : undefined;
          finish(() => resolve({ version: 1, requestId, ok: true, wrappingKey }));
        }
      }

      port.onMessage.addListener(receive);
      port.onDisconnect.addListener(disconnected);
      deadline.addEventListener("abort", aborted, { once: true });
      try {
        port.postMessage({
          ...request,
          version: 1,
          requestId,
          ...(wantsTouchProgress && { touchProgress: true }),
        });
      } catch {
        fail("hostUnavailable");
      }
    });
  }
}
