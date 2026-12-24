import { chmod, readFile, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import { Plugin } from "@opencode/plugin/tui"
import { ProviderManagerRPC } from "./rpc.js"
import { fetchModels, parseModelIDs } from "./discovery.js"
import type { ExportFormat } from "./formats.js"

type DiscoveredModel = { id: string; name: string }
type PublicProvider = { id: string; name: string; baseURL: string; modelCount: number }

function resolveUserPath(input: string, baseDir: string): string {
  const value = input.trim()
  if (value === "~") return homedir()
  if (value.startsWith("~/")) return join(homedir(), value.slice(2))
  return isAbsolute(value) ? value : resolve(baseDir, value)
}

function formatFromPath(path: string): ExportFormat | undefined {
  const lower = path.toLowerCase()
  if (lower.endsWith(".json")) return "json"
  if (lower.endsWith(".csv")) return "csv"
  if (lower.endsWith(".env")) return "env"
  return undefined
}

function slug(value: string): string {
  const result = value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
  return `custom-${result || "provider"}`
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

export default Plugin.define({
  id: "opencode-provider-manager.tui",
  async setup(context) {
    const rpc = context.client.rpc(ProviderManagerRPC)

    // Route RPCs to this TUI's location so its catalog reload completes before we refresh it.
    function rpcOptions() {
      const directory = context.location?.directory
      return directory ? { location: { directory } } : undefined
    }

    // Sync can skip a location already marked current; invalidate first so the fetch runs.
    async function syncProviderCatalog() {
      const ref = context.location ?? context.data.location.default()
      // Pass only the directory: the context ref also carries project data, which changes the catalog the server returns.
      const location = { directory: ref.directory }
      context.data.location.provider.invalidate(location)
      context.data.location.model.invalidate(location)
      await Promise.all([
        context.data.location.provider.sync(location),
        context.data.location.model.sync(location),
      ])
    }

    // The initial client snapshot can land before server plugins register their providers.
    await syncProviderCatalog().catch(() => undefined)

    async function listProviders(): Promise<PublicProvider[]> {
      const result = await rpc.list({}, rpcOptions())
      return (result as { providers: PublicProvider[] }).providers
    }

    // A scrollable, searchable picker: the alert preview clipped long model lists and could not scroll.
    async function chooseModels(discovered: DiscoveredModel[]): Promise<DiscoveredModel[] | undefined> {
      const chosen = new Set<string>()
      const selected = () => discovered.filter((model) => chosen.has(model.id))
      while (true) {
        const value = await context.ui.dialog.select<string>({
          title: `Select models · ${chosen.size}/${discovered.length} selected`,
          placeholder:
            chosen.size > 0
              ? "Type to filter · enter selects a model · esc saves selection"
              : "Type to filter · enter selects a model · esc cancels",
          search: (query, options) => {
            const needle = query.trim().toLowerCase()
            if (!needle) return options
            return options.filter((option) =>
              `${option.title} ${option.description ?? ""}`.toLowerCase().includes(needle),
            )
          },
          options: [
            ...(chosen.size > 0
              ? [{ title: `Done · use ${chosen.size} selected model${chosen.size === 1 ? "" : "s"}`, value: "__done" }]
              : []),
            { title: `Add all ${discovered.length} models`, value: "__all" },
            ...discovered.map((model) => ({
              title: `${chosen.has(model.id) ? "✓" : "·"} ${model.name !== model.id ? model.name : model.id}`,
              value: model.id,
              description: model.id,
            })),
          ],
        })
        if (value === "__all") return discovered
        if (value === "__done") return selected()
        if (value === undefined) return chosen.size > 0 ? selected() : undefined
        if (chosen.has(value)) chosen.delete(value)
        else {
          chosen.add(value)
          if (discovered.length === 1) return selected()
        }
      }
    }

    async function addProvider() {
      const name = await context.ui.dialog.prompt({
        title: "Provider name",
        placeholder: "My Provider",
      })
      if (!name?.trim()) return

      const suggestedID = slug(name)
      const chosenID = await context.ui.dialog.prompt({
        title: "Provider ID (leave empty to use the suggested ID)",
        placeholder: suggestedID,
      })
      const id = (chosenID?.trim() || suggestedID).toLowerCase()

      const baseURL = await context.ui.dialog.prompt({
        title: `Base URL · provider ID: ${id}`,
        placeholder: "https://api.example.com/v1",
      })
      if (!baseURL?.trim()) return

      const apiKey = await context.ui.dialog.prompt({
        title: "API key (optional)",
        placeholder: "Paste a bearer API key, or leave empty if not required",
      })

      try {
        const endpoint = new URL(baseURL.trim())
        const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"])
        if (endpoint.protocol === "http:" && !localHosts.has(endpoint.hostname)) {
          const accepted = await context.ui.dialog.confirm({
            title: "Insecure HTTP endpoint",
            message: "This endpoint uses plain HTTP. Your API key and prompts may be exposed to the network. Continue only if this is a trusted private network.",
            label: { confirm: "Continue with HTTP", cancel: "Cancel" },
          })
          if (!accepted) return
        }
      } catch {
        // fetchModels validates the URL and reports the actionable error below.
      }

      context.ui.toast.show({
        title: "Discovering models",
        message: `Fetching ${baseURL.trim().replace(/\/+$/, "")}/models`,
        variant: "info",
      })

      let discovered: DiscoveredModel[]
      try {
        discovered = await fetchModels({
          baseURL: baseURL.trim(),
          ...(apiKey?.trim() ? { apiKey: apiKey.trim() } : {}),
        })
      } catch (error) {
        const manual = await context.ui.dialog.prompt({
          title: "Model discovery failed",
          description: `${errorMessage(error)} Enter model IDs manually (comma or space separated), or leave empty to cancel.`,
          placeholder: "model-id-1, model-id-2",
        })
        if (!manual?.trim()) return
        discovered = parseModelIDs(manual)
        if (discovered.length === 0) {
          await context.ui.dialog.alert({
            title: "No valid model IDs",
            message: "Enter comma or space separated model IDs without # or control characters.",
          })
          return
        }
      }

      const models = await chooseModels(discovered)
      if (!models) {
        context.ui.toast.show({ title: "Provider not saved", message: "No models were selected.", variant: "info" })
        return
      }

      const existing = await listProviders()
      if (existing.some((provider) => provider.id === id)) {
        const replace = await context.ui.dialog.confirm({
          title: "Replace existing provider?",
          message: `A managed provider with ID '${id}' already exists. Replace its URL, key, and model list?`,
        })
        if (!replace) return
      }

      const save = await context.ui.dialog.confirm({
        title: "Save custom provider?",
        message: `${name.trim()}\nID: ${id}\nURL: ${baseURL.trim()}\nModels: ${models.length}\n\nThe API key is stored in local plugin storage and passed to the active provider runtime. Treat your OpenCode data directory and local server API as sensitive.`,
        label: { confirm: "Save provider", cancel: "Cancel" },
      })
      if (!save) return

      try {
        const result = await rpc.save(
          {
            id,
            name: name.trim(),
            baseURL: baseURL.trim(),
            ...(apiKey?.trim() ? { apiKey: apiKey.trim() } : {}),
            models,
          },
          rpcOptions(),
        )
        await syncProviderCatalog()
        context.ui.toast.show({
          title: "Provider added",
          message: `${result.id}/${models[0]?.id ?? "model"} · ${result.modelCount} models. Open /models to select one.`,
          variant: "success",
          duration: 6000,
        })
      } catch (error) {
        await context.ui.dialog.alert({ title: "Could not save provider", message: errorMessage(error) })
      }
    }

    async function showProviders() {
      try {
        const providers = await listProviders()
        if (providers.length === 0) {
          await context.ui.dialog.alert({
            title: "No managed providers",
            message: "No custom providers have been added with Provider Manager yet.",
          })
          return
        }

        // Same clipping problem as the model list: show a scrollable list instead of one long alert.
        await context.ui.dialog.select<string>({
          title: `${providers.length} custom providers · esc to close`,
          options: providers.map((provider) => ({
            title: `${provider.name} (${provider.id})`,
            value: provider.id,
            description: `${provider.modelCount} models · ${provider.baseURL}`,
          })),
        })
      } catch (error) {
        await context.ui.dialog.alert({ title: "Could not list providers", message: errorMessage(error) })
      }
    }

    async function exportProviders() {
      try {
        const providers = await listProviders()
        if (providers.length === 0) {
          await context.ui.dialog.alert({
            title: "No managed providers",
            message: "Add a custom provider before exporting.",
          })
          return
        }

        const format = await context.ui.dialog.select<ExportFormat>({
          title: "Export format",
          options: [
            { title: "JSON", value: "json", description: "Complete provider records, readable and round-trip safe" },
            { title: "CSV", value: "csv", description: "One row per model, ready for spreadsheets" },
            { title: "Env", value: "env", description: "Shell-style PREFIX_* variables with API keys" },
          ],
        })
        if (!format) return

        const defaultPath = `~/opencode-providers.${format}`
        const input = await context.ui.dialog.prompt({
          title: `Export ${providers.length} provider${providers.length === 1 ? "" : "s"} as ${format.toUpperCase()}`,
          description: "The export includes API keys in plaintext. Save it somewhere private.",
          placeholder: defaultPath,
          value: defaultPath,
        })
        if (!input?.trim()) return

        const path = resolveUserPath(input, context.location?.directory ?? process.cwd())
        let exists = false
        try {
          await stat(path)
          exists = true
        } catch {
          // New file.
        }

        const confirmed = await context.ui.dialog.confirm({
          title: exists ? "Overwrite export file?" : "Export API keys?",
          message: `${path}\n\nThis file will contain ${providers.length} provider${providers.length === 1 ? "" : "s"} and their API keys in plaintext. Keep it private.`,
          label: { confirm: exists ? "Overwrite" : "Export", cancel: "Cancel" },
        })
        if (!confirmed) return

        const { content } = await rpc.exportProviders({ format }, rpcOptions()) as { content: string }
        await writeFile(path, content, { encoding: "utf8", mode: 0o600 })
        await chmod(path, 0o600).catch(() => undefined)
        context.ui.toast.show({
          title: "Providers exported",
          message: `${providers.length} provider${providers.length === 1 ? "" : "s"} → ${path} (${format.toUpperCase()})`,
          variant: "success",
          duration: 6000,
        })
      } catch (error) {
        await context.ui.dialog.alert({ title: "Could not export providers", message: errorMessage(error) })
      }
    }

    async function importProviders() {
      try {
        const input = await context.ui.dialog.prompt({
          title: "Import providers",
          description: "Read JSON, CSV, or env exports. Managed providers with the same ID are replaced.",
          placeholder: "~/opencode-providers.json",
        })
        if (!input?.trim()) return

        const path = resolveUserPath(input, context.location?.directory ?? process.cwd())
        let format = formatFromPath(path)
        if (!format) {
          format = await context.ui.dialog.select<ExportFormat>({
            title: "Import file format",
            options: [
              { title: "JSON", value: "json", description: "Array of provider objects" },
              { title: "CSV", value: "csv", description: "Rows with provider and model columns" },
              { title: "Env", value: "env", description: "PREFIX_ID / NAME / BASE_URL / API_KEY / MODELS variables" },
            ],
          })
          if (!format) return
        }

        const info = await stat(path)
        if (!info.isFile()) {
          await context.ui.dialog.alert({ title: "Could not import providers", message: `Not a regular file: ${path}` })
          return
        }
        if (info.size > 5 * 1024 * 1024) {
          await context.ui.dialog.alert({ title: "Could not import providers", message: "Import files must be smaller than 5 MB." })
          return
        }

        const content = await readFile(path, "utf8")
        const result = await rpc.importProviders({ content, format }, rpcOptions()) as { imported: number; skipped: string[] }
        if (result.imported > 0) await syncProviderCatalog()

        if (result.imported > 0) {
          context.ui.toast.show({
            title: "Providers imported",
            message: `${result.imported} provider${result.imported === 1 ? "" : "s"} loaded${result.skipped.length ? ` · ${result.skipped.length} skipped` : ""}`,
            variant: "success",
            duration: 6000,
          })
        }
        if (result.skipped.length > 0) {
          await context.ui.dialog.alert({
            title: result.imported > 0 ? "Some providers were skipped" : "No providers imported",
            message: result.skipped.join("\n"),
          })
        } else if (result.imported === 0) {
          await context.ui.dialog.alert({
            title: "No providers imported",
            message: "The file did not contain any providers to import.",
          })
        }
      } catch (error) {
        await context.ui.dialog.alert({ title: "Could not import providers", message: errorMessage(error) })
      }
    }

    async function removeProvider() {
      try {
        const providers = await listProviders()
        if (providers.length === 0) {
          await context.ui.dialog.alert({ title: "Nothing to remove", message: "No managed custom providers were found." })
          return
        }

        const id = await context.ui.dialog.select({
          title: "Choose a provider to remove",
          options: providers.map((provider) => ({
            title: `${provider.name} (${provider.id})`,
            value: provider.id,
            description: `${provider.modelCount} models · ${provider.baseURL}`,
          })),
        })
        if (!id) return

        const provider = providers.find((item) => item.id === id)
        const confirmed = await context.ui.dialog.confirm({
          title: "Remove provider?",
          message: `Remove ${provider?.name ?? id} (${id}) and its registered models? This does not affect other providers.`,
          label: { confirm: "Remove", cancel: "Keep" },
        })
        if (!confirmed) return

        const result = await rpc.remove({ id }, rpcOptions()) as { removed: boolean }
        if (!result.removed) {
          await context.ui.dialog.alert({ title: "Provider not found", message: `No managed provider with ID '${id}' exists.` })
          return
        }
        await syncProviderCatalog()
        context.ui.toast.show({ title: "Provider removed", message: id, variant: "success" })
      } catch (error) {
        await context.ui.dialog.alert({ title: "Could not remove provider", message: errorMessage(error) })
      }
    }

    async function openManager() {
      const action = await context.ui.dialog.select({
        title: "Provider Manager",
        options: [
          { title: "Add custom provider", value: "add", description: "Connect an OpenAI-compatible API and fetch its models" },
          { title: "List custom providers", value: "list", description: "Show providers managed by this plugin" },
          { title: "Import providers", value: "import", description: "Load providers and API keys from JSON, CSV, or env" },
          { title: "Export providers", value: "export", description: "Save providers and API keys as JSON, CSV, or env" },
          { title: "Remove custom provider", value: "remove", description: "Remove a provider and its models" },
        ],
      })
      if (action === "add") await addProvider()
      if (action === "list") await showProviders()
      if (action === "import") await importProviders()
      if (action === "export") await exportProviders()
      if (action === "remove") await removeProvider()
    }

    context.keymap.layer(() => ({
      mode: "global",
      priority: 20,
      commands: [
        {
          id: "opencode-provider-manager.open",
          title: "Open custom provider manager",
          group: "Provider Manager",
          palette: true,
          suggested: true,
          slash: { name: "provider" },
          run: async () => {
            try {
              await openManager()
            } catch (error) {
              await context.ui.dialog.alert({ title: "Provider Manager failed", message: errorMessage(error) })
            }
          },
        },
      ],
      bindings: ["opencode-provider-manager.open"],
    }))
  },
})
