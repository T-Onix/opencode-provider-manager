export type DiscoveredModel = {
  id: string
  name: string
}

export type DiscoverInput = {
  baseURL: string
  apiKey?: string
}

const MAX_MODELS = 1000

export function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

export function cleanBaseURL(value: string): URL {
  let parsed: URL
  try {
    parsed = new URL(value.trim())
  } catch {
    throw new Error("Enter a valid base URL, for example https://api.example.com/v1")
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("The base URL must use http:// or https://")
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("Do not include credentials, query parameters, or a fragment in the base URL")
  }

  parsed.pathname = parsed.pathname.replace(/\/+$/, "")
  return parsed
}

function modelsURL(baseURL: string): URL {
  const parsed = cleanBaseURL(baseURL)
  if (!parsed.pathname.toLowerCase().endsWith("/models")) {
    parsed.pathname = `${parsed.pathname}/models`.replace(/^\/\//, "/")
  }
  return parsed
}

export function parseModelIDs(value: string): DiscoveredModel[] {
  const seen = new Set<string>()
  const models: DiscoveredModel[] = []
  for (const raw of value.split(/[\s,]+/)) {
    const id = asString(raw)
    if (!id || id.length > 240 || id.includes("#") || /[\u0000-\u001f\u007f-\u009f]/.test(id) || seen.has(id)) continue
    seen.add(id)
    models.push({ id, name: id })
  }
  return models
}

export function parseModels(payload: unknown): DiscoveredModel[] {
  if (!payload || typeof payload !== "object") {
    throw new Error("The endpoint returned an unexpected response. Expected an OpenAI-compatible models list.")
  }

  const body = payload as { data?: unknown; models?: unknown }
  const candidates = Array.isArray(body.data)
    ? body.data
    : Array.isArray(body.models)
      ? body.models
      : undefined

  if (!candidates) {
    throw new Error("The endpoint did not return a `data` or `models` array. Expected GET /models in OpenAI format.")
  }

  const seen = new Set<string>()
  const models: DiscoveredModel[] = []

  for (const candidate of candidates) {
    const item = typeof candidate === "string"
      ? { id: candidate, name: candidate }
      : candidate && typeof candidate === "object"
        ? candidate as { id?: unknown; name?: unknown }
        : undefined

    const id = asString(item?.id)
    if (!id || id.length > 240 || id.includes("#") || /[\u0000-\u001f\u007f-\u009f]/.test(id) || seen.has(id)) continue

    seen.add(id)
    const displayName = asString(item?.name)?.replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    models.push({ id, name: displayName || id })
    if (models.length >= MAX_MODELS) break
  }

  if (models.length === 0) {
    throw new Error("The models endpoint responded, but no usable model IDs were found.")
  }

  return models.sort((a, b) => a.id.localeCompare(b.id))
}

export async function fetchModels(input: DiscoverInput, signal?: AbortSignal): Promise<DiscoveredModel[]> {
  const url = modelsURL(input.baseURL)
  const timeout = AbortSignal.timeout(20_000)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  const headers: Record<string, string> = { Accept: "application/json" }
  if (input.apiKey?.trim()) headers.Authorization = `Bearer ${input.apiKey.trim()}`

  let response: Response
  try {
    response = await fetch(url, { method: "GET", headers, signal: requestSignal, redirect: "error" })
  } catch {
    if (requestSignal.aborted && !signal?.aborted) {
      throw new Error("Model discovery timed out after 20 seconds. Check the URL and provider availability.")
    }
    throw new Error("Could not connect to the models endpoint. Check the URL, network, and TLS certificate. Redirects are blocked; use the endpoint's final URL.")
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Model discovery was rejected (HTTP ${response.status}). Check the API key and its permissions.`)
    }
    if (response.status === 404) {
      throw new Error("The models endpoint returned HTTP 404. Check that the base URL includes the correct API prefix (often /v1).")
    }
    throw new Error(`Model discovery failed with HTTP ${response.status}. The response body was hidden to avoid exposing credentials.`)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new Error("The models endpoint did not return valid JSON.")
  }

  return parseModels(payload)
}
