/**
 * Транспорт для запросов из WebView.
 *
 * В APK запросы идут через нативный мост PulseHttp (Kotlin, HttpURLConnection):
 * он не зависит от CORS-политики браузера, поэтому приватные эндпоинты Bybit
 * работают напрямую. В обычном браузере (dev-превью) используется fetch.
 */

export type HttpResult = { status: number; text: string };

export type HttpOptions = {
  body?: string;
  headers?: Record<string, string>;
};

export type Http = (
  method: string,
  url: string,
  options?: HttpOptions,
) => Promise<HttpResult>;

type NativeBridge = {
  request(
    method: string,
    url: string,
    body: string | null,
    headersJson: string | null,
  ): string;
};

function nativeBridge(): NativeBridge | undefined {
  return (window as unknown as { PulseHttp?: NativeBridge }).PulseHttp;
}

export const httpRequest: Http = async (method, url, options = {}) => {
  const bridge = nativeBridge();
  if (bridge) {
    const raw = bridge.request(
      method,
      url,
      options.body ?? null,
      options.headers ? JSON.stringify(options.headers) : null,
    );
    let parsed: { status?: number; body?: string; error?: string };
    try {
      parsed = JSON.parse(raw) as typeof parsed;
    } catch {
      throw new Error("Мост HTTP вернул некорректный ответ");
    }
    if (parsed.error) throw new Error(parsed.error);
    return { status: parsed.status ?? 0, text: parsed.body ?? "" };
  }

  const response = await fetch(url, {
    method,
    body: options.body,
    headers: options.headers,
  });
  return { status: response.status, text: await response.text() };
};
