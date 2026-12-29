// Some supported phones use WebView releases predating these APIs.
if (!Promise.withResolvers) {
  Promise.withResolvers = function <T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  };
}
if (!URL.canParse) {
  URL.canParse = (url: string | URL, base?: string | URL) => {
    try {
      return !!new URL(url, base);
    } catch {
      return false;
    }
  };
}
if (!AbortSignal.any) {
  AbortSignal.any = (signals: AbortSignal[]) => {
    const c = new AbortController();
    const stop = (event: Event) =>
      c.abort((event.target as AbortSignal).reason);
    for (const s of signals) {
      if (s.aborted) {
        c.abort(s.reason);
        break;
      }
      s.addEventListener("abort", stop, { signal: c.signal, once: true });
    }
    return c.signal;
  };
}
export {};
