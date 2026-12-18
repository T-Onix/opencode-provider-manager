import { Model, Plugin, Provider } from "@opencode/plugin"
import { ProviderManagerRPC } from "./rpc.js"
import { asString, cleanBaseURL } from "./discovery.js"
import { parseProviders, serializeProviders, type ExportFormat } from "./formats.js"

type DiscoveredModel = {
  id: string
  name: string
}

type StoredProvider = {
  id: string
  name: string
  baseURL: string
  apiKey?: string
  models: DiscoveredModel[]
}

type SaveInput = StoredProvider

const STORAGE_KEY = "providers"
const PROVIDER_PACKAGE = "@opencode/ai/providers/openai-compatible"

function loadStored(value: unknown): StoredProvider[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return []
    const item = entry as Record<string, unknown>
    const id = asString(item.id)
    const name = asString(item.name)
    const baseURL = asString(item.baseURL)
    const models = Array.isArray(item.models)
      ? item.models.flatMap((model) => {
          if (!model || typeof model !== "object") return []
          const candidate = model as Record<string, unknown>
          const modelID = asString(candidate.id)
          if (!modelID) return []
          return [{ id: modelID, name: asString(candidate.name) ?? modelID }]
        })
      : []

    if (!id || !name || !baseURL || models.length === 0) return []
    const apiKey = asString(item.apiKey)
    return [{ id, name, baseURL, ...(apiKey ? { apiKey } : {}), models }]
  })
}

function validateProvider(input: SaveInput): StoredProvider {
  const id = (asString(input?.id) ?? "").toLowerCase()
  const name = asString(input?.name) ?? ""
  const baseURL = cleanBaseURL(asString(input?.baseURL) ?? "").toString().replace(/\/$/, "")
  if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(id)) {
    throw new Error("Provider ID must be 2–64 characters using lowercase letters, numbers, hyphens, or underscores.")
  }
  if (!name || name.length > 100) throw new Error("Provider name must be between 1 and 100 characters.")
  if (!Array.isArray(input?.models) || input.models.length === 0) {
    throw new Error("Select at least one model before saving the provider.")
  }

  const models = input.models.flatMap((item) => {
    const modelID = asString(item?.id)
    if (!modelID || modelID.length > 240 || modelID.includes("#") || /[\u0000-\u001f\u007f-\u009f]/.test(modelID)) return []
    return [{ id: modelID, name: asString(item.name) ?? modelID }]
  })
  if (models.length === 0) throw new Error("No valid models were selected.")

  const apiKey = asString(input.apiKey)
  return { id, name, baseURL, ...(apiKey ? { apiKey } : {}), models }
}

function providerDefinition(entry: StoredProvider) {
  const providerID = Provider.ID.make(entry.id)
  const info = {
    ...Provider.Info.empty(providerID),
    name: entry.name,
    activation: "enabled" as const,
    package: PROVIDER_PACKAGE,
    settings: {
      baseURL: entry.baseURL,
      ...(entry.apiKey ? { apiKey: entry.apiKey } : {}),
    },
  }

  const models = entry.models.map((item) => {
    const modelID = Model.ID.make(item.id)
    return {
      ...Model.Info.default(providerID, modelID),
      modelID,
      name: item.name,
    }
  })

  return { info, models }
}

function publicList(entries: StoredProvider[]) {
  return entries.map(({ id, name, baseURL, models }) => ({
    id,
    name,
    baseURL,
    modelCount: models.length,
  }))
}

export default Plugin.define({
  id: "opencode-provider-manager",
  async setup(ctx) {
    let providers = loadStored(await ctx.storage.get(STORAGE_KEY))

    // Register the transform once. provider.reload() replays it with the latest `providers` array.
    const providerRegistration = await ctx.provider.transform((editor) => {
      for (const entry of providers) editor.add(providerDefinition(entry))
    })

    // Providers are stored globally, but each location runs its own plugin instance.
    // Pick up changes saved by another location's instance and rebuild this location's catalog.
    let refresh = Promise.resolve()
    const syncFromStorage = () => {
      refresh = refresh
        .then(async () => {
          const next = loadStored(await ctx.storage.get(STORAGE_KEY))
          if (JSON.stringify(next) === JSON.stringify(providers)) return
          providers = next
          await ctx.provider.reload()
        })
        .catch(() => undefined)
      return refresh
    }

    const abort = new AbortController()
    const events = (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: ["provider.updated", "model.updated"],
          signal: abort.signal,
        })) {
          if (event.location?.directory === ctx.location.directory) continue
          await syncFromStorage()
        }
      } catch {
        // Subscription aborted during cleanup.
      }
    })()

    const registration = await ctx.rpc.register(ProviderManagerRPC, {
      save: async (rawInput) => {
        const entry = validateProvider(rawInput as SaveInput)
        const previous = providers
        const exists = providers.some((item) => item.id === entry.id)

        if (!exists) {
          const configured = await ctx.provider.list()
          if (configured.data.some((item) => item.id === entry.id)) {
            throw new Error(`Provider ID '${entry.id}' is already used by another OpenCode provider. Choose a different ID.`)
          }
        }

        providers = [...providers.filter((item) => item.id !== entry.id), entry]
        try {
          await ctx.storage.set(STORAGE_KEY, providers)
          await ctx.provider.reload()
        } catch (error) {
          providers = previous
          await ctx.storage.set(STORAGE_KEY, providers)
          await ctx.provider.reload().catch(() => undefined)
          throw error
        }

        return { id: entry.id, modelCount: entry.models.length }
      },
      list: async () => ({ providers: publicList(providers) }),
      remove: async (rawInput) => {
        const { id } = rawInput as { id: string }
        const previous = providers
        const next = providers.filter((item) => item.id !== id)
        if (next.length === previous.length) return { removed: false }

        providers = next
        try {
          await ctx.storage.set(STORAGE_KEY, providers)
          await ctx.provider.reload()
        } catch (error) {
          providers = previous
          await ctx.storage.set(STORAGE_KEY, providers)
          await ctx.provider.reload().catch(() => undefined)
          throw error
        }
        return { removed: true }
      },
      exportProviders: async (rawInput) => {
        const { format } = rawInput as { format: ExportFormat }
        return { content: serializeProviders(providers, format) }
      },
      importProviders: async (rawInput) => {
        const { content, format } = rawInput as { content: string; format: ExportFormat }
        const skipped: string[] = []
        const accepted = new Map<string, StoredProvider>()
        const configured = new Set((await ctx.provider.list()).data.map((item) => item.id))
        const managed = new Set(providers.map((item) => item.id))

        for (const [index, raw] of parseProviders(content, format).entries()) {
          let entry: StoredProvider
          try {
            entry = validateProvider(raw as SaveInput)
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error)
            skipped.push(`Entry ${index + 1}: ${reason}`)
            continue
          }
          if (!managed.has(entry.id) && configured.has(entry.id)) {
            skipped.push(`${entry.id}: Provider ID is already used by another OpenCode provider.`)
            continue
          }
          accepted.set(entry.id, entry)
        }

        if (accepted.size === 0) return { imported: 0, skipped }
        const previous = providers
        providers = [...providers.filter((item) => !accepted.has(item.id)), ...accepted.values()]
        try {
          await ctx.storage.set(STORAGE_KEY, providers)
          await ctx.provider.reload()
        } catch (error) {
          providers = previous
          await ctx.storage.set(STORAGE_KEY, providers)
          await ctx.provider.reload().catch(() => undefined)
          throw error
        }
        return { imported: accepted.size, skipped }
      },
    })

    return async () => {
      abort.abort()
      await events
      try {
        await registration.dispose()
      } finally {
        await providerRegistration.dispose()
      }
    }
  },
})
