import { mock } from "jest-mock-extended";

import {
  TINYTOUCH_NATIVE_HOST,
  TinyTouchNativeMessagingTransport,
} from "./tinytouch-native-messaging.transport";

describe("TinyTouchNativeMessagingTransport", () => {
  const transport = new TinyTouchNativeMessagingTransport();
  let port: ReturnType<typeof mock<chrome.runtime.Port>>;

  beforeEach(() => {
    port = mock<chrome.runtime.Port>({
      onMessage: mock<chrome.runtime.Port["onMessage"]>(),
      onDisconnect: mock<chrome.runtime.Port["onDisconnect"]>(),
    });
    chrome.runtime.connectNative = jest.fn().mockReturnValue(port);
  });

  afterEach(() => {
    Reflect.deleteProperty(chrome.runtime, "connectNative");
  });

  it("preserves the firmware capability error and closes the port", async () => {
    const result = transport.request({ operation: "status" }, new AbortController().signal);
    const request = port.postMessage.mock.calls[0][0];
    jest.mocked(port.onMessage.addListener).mock.calls[0][0](
      {
        version: 1,
        requestId: request.requestId,
        ok: false,
        error: "firmwareUnsupported",
      },
      port,
    );

    await expect(result).rejects.toMatchObject({ code: "firmwareUnsupported" });
    expect(chrome.runtime.connectNative).toHaveBeenCalledWith(TINYTOUCH_NATIVE_HOST);
    expect(port.disconnect).toHaveBeenCalledTimes(1);
  });

  it.each([
    "touchRejected",
    "timeout",
    "busy",
    "appUnavailable",
    "deviceUnavailable",
    "bindingChanged",
  ])("passes the host error %s through so the lock screen can react", async (code) => {
    const result = transport.request(
      { operation: "unlock", userId: "account", bindingId: "binding" },
      new AbortController().signal,
    );
    const request = port.postMessage.mock.calls[0][0];
    jest
      .mocked(port.onMessage.addListener)
      .mock.calls[0][0]({ version: 1, requestId: request.requestId, ok: false, error: code }, port);

    await expect(result).rejects.toMatchObject({ code });
  });

  it("does not pass an unknown host error through", async () => {
    const result = transport.request({ operation: "status" }, new AbortController().signal);
    const request = port.postMessage.mock.calls[0][0];
    jest
      .mocked(port.onMessage.addListener)
      .mock.calls[0][0](
        { version: 1, requestId: request.requestId, ok: false, error: "<script>" },
        port,
      );

    await expect(result).rejects.toMatchObject({ code: "rejected" });
  });

  it("rejects a response to a different request", async () => {
    const result = transport.request({ operation: "status" }, new AbortController().signal);
    jest.mocked(port.onMessage.addListener).mock.calls[0][0](
      {
        version: 1,
        requestId: "different-request",
        ok: true,
      },
      port,
    );

    await expect(result).rejects.toMatchObject({ code: "invalidResponse" });
  });

  it("shows readiness on the same port and waits for the separate final result", async () => {
    const onTouchReady = jest.fn();
    const result = transport.request(
      { operation: "unlock", userId: "account", bindingId: "binding" },
      new AbortController().signal,
      onTouchReady,
    );
    const request = port.postMessage.mock.calls[0][0];
    expect(request.touchProgress).toBe(true);
    const receive = jest.mocked(port.onMessage.addListener).mock.calls[0][0];
    receive({ version: 1, requestId: request.requestId, event: "touchReady" }, port);
    expect(onTouchReady).toHaveBeenCalledTimes(1);
    expect(port.disconnect).not.toHaveBeenCalled();

    const wrappingKey = Buffer.alloc(32).toString("base64");
    receive({ version: 1, requestId: request.requestId, ok: true, wrappingKey }, port);
    await expect(result).resolves.toMatchObject({ ok: true, wrappingKey });
  });

  it("ignores stale readiness by rejecting the mismatched request", async () => {
    const onTouchReady = jest.fn();
    const result = transport.request(
      { operation: "enroll", userId: "account", bindingId: "binding" },
      new AbortController().signal,
      onTouchReady,
    );
    jest
      .mocked(port.onMessage.addListener)
      .mock.calls[0][0](
        { version: 1, requestId: "previous-enrollment", event: "touchReady" },
        port,
      );
    await expect(result).rejects.toMatchObject({ code: "invalidResponse" });
    expect(onTouchReady).not.toHaveBeenCalled();
  });

  it("closes the channel without accepting a reply after cancellation", async () => {
    const controller = new AbortController();
    const onTouchReady = jest.fn();
    const result = transport.request(
      { operation: "unlock", userId: "account", bindingId: "binding" },
      controller.signal,
      onTouchReady,
    );
    const { requestId } = port.postMessage.mock.calls[0][0];
    const receive = jest.mocked(port.onMessage.addListener).mock.calls[0][0];
    controller.abort();
    receive({ version: 1, requestId, event: "touchReady" }, port);

    await expect(result).rejects.toMatchObject({ code: "canceled" });
    expect(onTouchReady).not.toHaveBeenCalled();
    expect(port.onMessage.removeListener).toHaveBeenCalled();
    expect(port.disconnect).toHaveBeenCalledTimes(1);
  });
});
