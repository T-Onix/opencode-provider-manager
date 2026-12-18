export type ExportFormat = "json" | "csv" | "env"

export type FormatModel = {
  id: string
  name: string
}

export type FormatProvider = {
  id: string
  name: string
  baseURL: string
  apiKey?: string
  models: FormatModel[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function pick(input: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (input[key] !== undefined) return input[key]
  }
  return undefined
}

function normalizeModel(value: unknown): unknown {
  if (typeof value === "string") {
    const id = text(value) ?? ""
    return { id, name: id }
  }
  if (!isRecord(value)) return value
  const id = text(pick(value, ["id", "modelId", "model_id", "modelId", "model", "name"])) ?? ""
  const name = text(pick(value, ["name", "displayName", "display_name"])) ?? id
  return { id, name }
}

function parseModelsValue(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.map(normalizeModel)
  if (typeof value !== "string") return []
  const trimmed = value.trim()
  if (!trimmed) return []
  if (trimmed.startsWith("[")) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      throw new Error("Invalid models list: expected a JSON array or comma-separated model IDs.")
    }
    if (!Array.isArray(parsed)) {
      throw new Error("Invalid models list: expected a JSON array or comma-separated model IDs.")
    }
    return parsed.map(normalizeModel)
  }
  return trimmed
    .split(/[,;|]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((id) => ({ id, name: id }))
}

function normalizeProvider(input: unknown): unknown {
  if (!isRecord(input)) return input
  const models = pick(input, ["models", "modelList", "model_list"])
  const normalized: Record<string, unknown> = {
    id: pick(input, ["id", "providerId", "provider_id"]),
    name: pick(input, ["name", "providerName", "provider_name"]),
    baseURL: pick(input, ["baseURL", "baseUrl", "base_url", "url", "endpoint"]),
    models: parseModelsValue(models),
  }
  const apiKey = pick(input, ["apiKey", "api_key", "key"])
  if (typeof apiKey === "string" && apiKey.trim()) normalized.apiKey = apiKey.trim()
  return normalized
}

function serializeJSON(providers: FormatProvider[]): string {
  const data = providers.map((provider) => ({
    id: provider.id,
    name: provider.name,
    baseURL: provider.baseURL,
    ...(provider.apiKey ? { apiKey: provider.apiKey } : {}),
    models: provider.models.map((model) => ({ id: model.id, name: model.name })),
  }))
  return `${JSON.stringify(data, null, 2)}\n`
}

function parseJSON(content: string): unknown[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(content.replace(/^\uFEFF/, ""))
  } catch {
    throw new Error("Invalid JSON export file.")
  }

  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.providers)
      ? parsed.providers
      : isRecord(parsed)
        ? [parsed]
        : undefined
  if (!list) {
    throw new Error("JSON import must be an array of providers or an object with a providers array.")
  }
  return list.map(normalizeProvider)
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

function serializeCSV(providers: FormatProvider[]): string {
  const rows = [["id", "name", "baseURL", "apiKey", "modelId", "modelName"].join(",")]
  for (const provider of providers) {
    for (const model of provider.models) {
      rows.push(
        [provider.id, provider.name, provider.baseURL, provider.apiKey ?? "", model.id, model.name]
          .map(csvCell)
          .join(","),
      )
    }
  }
  return `${rows.join("\r\n")}\r\n`
}

function parseCSVRows(content: string): string[][] {
  const input = content.replace(/^\uFEFF/, "")
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let quoted = false

  const pushRow = () => {
    row.push(field)
    if (row.some((cell) => cell.length > 0)) rows.push(row)
    row = []
    field = ""
  }

  for (let index = 0; index < input.length; index++) {
    const char = input[index]
    if (quoted) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          field += '"'
          index++
        } else {
          quoted = false
        }
      } else {
        field += char
      }
      continue
    }

    if (char === '"') {
      if (field.length === 0) quoted = true
      else field += char
    } else if (char === ",") {
      row.push(field)
      field = ""
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && input[index + 1] === "\n") index++
      pushRow()
    } else {
      field += char
    }
  }

  if (quoted) throw new Error("Invalid CSV file: unterminated quoted field.")
  if (field.length > 0 || row.length > 0) pushRow()
  return rows
}

function headerKey(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, "")
}

const CSV_ALIASES = {
  id: new Set(["id", "providerid"]),
  name: new Set(["name", "providername"]),
  baseURL: new Set(["baseurl", "url", "endpoint"]),
  apiKey: new Set(["apikey", "key"]),
  modelId: new Set(["modelid", "model"]),
  modelName: new Set(["modelname", "displayname"]),
  models: new Set(["models", "modellist"]),
}

function parseCSV(content: string): unknown[] {
  const rows = parseCSVRows(content)
  if (rows.length === 0) throw new Error("The CSV file is empty.")

  const headers = rows[0].map(headerKey)
  const column = (aliases: Set<string>) => headers.findIndex((header) => aliases.has(header))
  const columns = {
    id: column(CSV_ALIASES.id),
    name: column(CSV_ALIASES.name),
    baseURL: column(CSV_ALIASES.baseURL),
    apiKey: column(CSV_ALIASES.apiKey),
    modelId: column(CSV_ALIASES.modelId),
    modelName: column(CSV_ALIASES.modelName),
    models: column(CSV_ALIASES.models),
  }

  if (columns.id === -1 && columns.name === -1) {
    throw new Error("CSV header is missing an id or name column.")
  }
  if (columns.baseURL === -1) {
    throw new Error("CSV header is missing a baseURL column.")
  }
  if (columns.modelId === -1 && columns.models === -1) {
    throw new Error("CSV header is missing a modelId or models column.")
  }

  const providers = new Map<string, { id: string; name: string; baseURL: string; apiKey?: string; models: Map<string, FormatModel> }>()
  for (const row of rows.slice(1)) {
    const value = (index: number) => (index === -1 ? "" : (row[index] ?? "").trim())
    const id = value(columns.id)
    const name = value(columns.name)
    const baseURL = value(columns.baseURL)
    const apiKey = value(columns.apiKey)
    const key = id || `${name}\u0000${baseURL}\u0000${apiKey}`
    let provider = providers.get(key)
    if (!provider) {
      provider = {
        id,
        name,
        baseURL,
        ...(apiKey ? { apiKey } : {}),
        models: new Map(),
      }
      providers.set(key, provider)
    } else {
      if (!provider.name && name) provider.name = name
      if (!provider.baseURL && baseURL) provider.baseURL = baseURL
      if (!provider.apiKey && apiKey) provider.apiKey = apiKey
    }

    const modelId = value(columns.modelId)
    const models = modelId
      ? [{ id: modelId, name: value(columns.modelName) || modelId }]
      : parseModelsValue(value(columns.models))
    for (const model of models) {
      const normalized = normalizeModel(model)
      if (!isRecord(normalized)) continue
      const item = normalized as unknown as FormatModel
      if (item.id) provider.models.set(item.id, item)
    }
  }

  return [...providers.values()].map((provider) => ({
    id: provider.id,
    name: provider.name,
    baseURL: provider.baseURL,
    ...(provider.apiKey ? { apiKey: provider.apiKey } : {}),
    models: [...provider.models.values()],
  }))
}

function envPrefix(id: string, used: Set<string>): string {
  let base = id.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "PROVIDER"
  if (!/^[A-Z_]/.test(base)) base = `PROVIDER_${base}`
  let prefix = base
  let suffix = 2
  while (used.has(prefix)) prefix = `${base}_${suffix++}`
  used.add(prefix)
  return prefix
}

function envValue(value: string): string {
  if (value && /^[A-Za-z0-9_./:@+-]+$/.test(value)) return value
  if (!value.includes("'") && !value.includes("\n") && !value.includes("\r")) return `'${value}'`
  return JSON.stringify(value)
}

function serializeENV(providers: FormatProvider[]): string {
  const used = new Set<string>()
  const lines = [
    "# OpenCode Provider Manager export",
    "# Contains API keys in plaintext. Keep this file private.",
    "",
  ]
  for (const provider of providers) {
    const prefix = envPrefix(provider.id, used)
    lines.push(`# ${provider.name}`)
    lines.push(`${prefix}_ID=${envValue(provider.id)}`)
    lines.push(`${prefix}_NAME=${envValue(provider.name)}`)
    lines.push(`${prefix}_BASE_URL=${envValue(provider.baseURL)}`)
    if (provider.apiKey) lines.push(`${prefix}_API_KEY=${envValue(provider.apiKey)}`)
    lines.push(`${prefix}_MODELS=${envValue(JSON.stringify(provider.models))}`)
    lines.push("")
  }
  return `${lines.join("\n")}\n`
}

function parseEnvValue(raw: string): string {
  const input = raw.trim()
  if (!input) return ""
  if (input[0] === "'") {
    const end = input.indexOf("'", 1)
    if (end === -1) throw new Error("Invalid env file: unterminated single-quoted value.")
    const rest = input.slice(end + 1).trim()
    if (rest && !rest.startsWith("#")) throw new Error("Invalid env file: unexpected text after quoted value.")
    return input.slice(1, end)
  }
  if (input[0] === '"') {
    let index = 1
    while (index < input.length) {
      if (input[index] === "\\") {
        index += 2
        continue
      }
      if (input[index] === '"') break
      index++
    }
    if (index >= input.length) throw new Error("Invalid env file: unterminated double-quoted value.")
    const token = input.slice(0, index + 1)
    const rest = input.slice(index + 1).trim()
    if (rest && !rest.startsWith("#")) throw new Error("Invalid env file: unexpected text after quoted value.")
    try {
      const value = JSON.parse(token) as unknown
      return typeof value === "string" ? value : ""
    } catch {
      throw new Error("Invalid env file: could not decode quoted value.")
    }
  }
  return input.replace(/\s+#.*$/, "").trim()
}

const ENV_SUFFIXES = [
  ["_BASE_URL", "baseURL"],
  ["_API_KEY", "apiKey"],
  ["_MODELS", "models"],
  ["_NAME", "name"],
  ["_ID", "id"],
] as const

function deriveEnvID(prefix: string): string {
  const id = prefix.toLowerCase().replace(/_+/g, "-").replace(/^-+|-+$/g, "")
  return id.length >= 2 ? id : `custom-${id || "provider"}`
}

function parseENV(content: string): unknown[] {
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/)
  const groups = new Map<string, { id?: string; name?: string; baseURL?: string; apiKey?: string; models?: unknown[] }>()

  for (let index = 0; index < lines.length; index++) {
    let line = lines[index].trim()
    if (!line || line.startsWith("#")) continue
    if (line.startsWith("export ")) line = line.slice(7).trim()
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!match) throw new Error(`Invalid env file on line ${index + 1}: expected KEY=VALUE.`)

    const key = match[1].toUpperCase()
    const suffix = ENV_SUFFIXES.find(([ending]) => key.endsWith(ending))
    if (!suffix) continue
    const prefix = key.slice(0, -suffix[0].length)
    if (!prefix) continue

    const value = parseEnvValue(match[2])
    let group = groups.get(prefix)
    if (!group) {
      group = {}
      groups.set(prefix, group)
    }
    if (suffix[1] === "models") group.models = parseModelsValue(value)
    else group[suffix[1]] = value
  }

  const providers: unknown[] = []
  for (const [prefix, group] of groups) {
    if (!group.baseURL && !group.id) continue
    const id = text(group.id) ?? deriveEnvID(prefix)
    const name = text(group.name) ?? id
    providers.push({
      id,
      name,
      baseURL: group.baseURL ?? "",
      ...(group.apiKey ? { apiKey: group.apiKey } : {}),
      models: group.models ?? [],
    })
  }
  if (providers.length === 0) {
    throw new Error(
      "No provider blocks were found in the env file. Expected keys like CUSTOM_FOO_ID, CUSTOM_FOO_NAME, CUSTOM_FOO_BASE_URL, CUSTOM_FOO_API_KEY, and CUSTOM_FOO_MODELS.",
    )
  }
  return providers
}

export function serializeProviders(providers: FormatProvider[], format: ExportFormat): string {
  if (format === "json") return serializeJSON(providers)
  if (format === "csv") return serializeCSV(providers)
  return serializeENV(providers)
}

export function parseProviders(content: string, format: ExportFormat): unknown[] {
  if (format === "json") return parseJSON(content)
  if (format === "csv") return parseCSV(content)
  return parseENV(content)
}
