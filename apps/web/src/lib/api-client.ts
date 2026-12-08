import { apiErrorSchema, type ApiError } from "@pos/contracts/auth";

/** Browser-side API calls: same origin, JSON, the CSRF token on mutations. */
export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly info: ApiError,
  ) {
    super(info.message);
  }
  get code() {
    return this.info.code;
  }
}

export interface ApiOptions {
  method?: "GET" | "POST";
  body?: unknown;
  csrf?: string;
  headers?: Record<string, string>;
}

export async function api<T>(path: string, opts: ApiOptions = {}): Promise<T> {
  const method = opts.method ?? (opts.body === undefined ? "GET" : "POST");
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        ...(method !== "GET" ? { "content-type": "application/json" } : {}),
        ...(opts.csrf ? { "x-csrf-token": opts.csrf } : {}),
        ...opts.headers,
      },
      body: method === "GET" ? undefined : JSON.stringify(opts.body ?? {}),
    });
  } catch {
    throw new ApiClientError(0, {
      code: "internal",
      message: "No connection to the server. Check the network.",
    });
  }
  const text = await res.text();
  const data: unknown = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const parsed = apiErrorSchema.safeParse(data);
    throw new ApiClientError(
      res.status,
      parsed.success
        ? parsed.data.error
        : { code: "internal", message: `Server error (${res.status})` },
    );
  }
  return data as T;
}
