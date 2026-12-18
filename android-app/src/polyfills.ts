// Compatibility shims for older Android WebViews.

const signalAny = AbortSignal as unknown as {
  timeout?: (milliseconds: number) => AbortSignal;
};

if (typeof signalAny.timeout !== "function") {
  signalAny.timeout = (milliseconds: number): AbortSignal => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
    }, milliseconds);
    // Node-style timer objects are irrelevant here; clear via AbortSignal cleanup.
    controller.signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer as unknown as ReturnType<typeof setTimeout>);
      },
      { once: true },
    );
    return controller.signal;
  };
}
