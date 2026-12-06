let sessionToken = "";
export function setSessionToken(value: string): void {
  sessionToken = value;
}
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
  }
}
export async function apiResponse(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const response = await fetch("/api/v1" + path, {
    ...init,
    cache: "no-store",
    signal: init.signal ?? AbortSignal.timeout(30000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${sessionToken}`,
      "x-correlation-id": crypto.randomUUID(),
      ...init.headers,
    },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      message?: string;
      error?: { message?: string; code?: string };
    };
    throw new ApiError(
      response.status,
      body.error?.message ??
        body.message ??
        `Request failed (${response.status})`,
      body.error?.code,
    );
  }
  return response;
}
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await apiResponse(path, init);
  return response.status === 204
    ? (undefined as T)
    : (response.json() as Promise<T>);
}
