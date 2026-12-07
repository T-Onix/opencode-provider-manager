import { Plugin } from "@opencode/plugin/tui"
import { ProviderManagerRPC } from "./rpc.js"
import { fetchModels } from "./discovery.js"

type DiscoveredModel = { id: string; name: string }
type PublicProvider = { id: string; name: string; baseURL: string; modelCount: number }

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
  setup(context) {
    const rpc = context.client.rpc(ProviderManagerRPC)

    async function syncProviderCatalog() {
      const location = context.location ?? context.data.location.default()
      await Promise.all([
        context.data.location.provider.sync(location),
        context.data.location.model.sync(location),
      ])
      context.data.location.provider.invalidate(location)
      context.data.location.model.invalidate(location)
    }

    async function listProviders(): Promise<PublicProvider[]> {
      const result = await rpc.list({})
      return (result as { providers: PublicProvider[] }).providers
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
        await context.ui.dialog.alert({ title: "Model discovery failed", message: errorMessage(error) })
        return
      }

      const previewLimit = 100
      const preview = discovered.slice(0, previewLimit)
        .map((model) => `• ${model.id}${model.name !== model.id ? ` — ${model.name}` : ""}`)
        .join("\n")
      const remainder = discovered.length > previewLimit
        ? `\n… and ${discovered.length - previewLimit} more models.`
        : ""

      await context.ui.dialog.alert({
        title: `Found ${discovered.length} models`,
        message: `${preview}${remainder}\n\nNext, enter '*' to add all models, or a comma-separated list of exact model IDs.`,
      })

      const selection = await context.ui.dialog.prompt({
        title: "Models to add",
        placeholder: "* for all, or model-a,model-b (empty also means all)",
      })
      if (selection === undefined) return

      let models = discovered
      const trimmedSelection = selection.trim()
      if (trimmedSelection && trimmedSelection !== "*") {
        const wanted = new Set(trimmedSelection.split(",").map((item) => item.trim()).filter(Boolean))
        models = discovered.filter((model) => wanted.has(model.id))
        const missing = [...wanted].filter((id) => !discovered.some((model) => model.id === id))
        if (missing.length) {
          await context.ui.dialog.alert({
            title: "Unknown model IDs",
            message: `These IDs were not returned by the endpoint:\n${missing.join("\n")}\n\nNo provider was saved.`,
          })
          return
        }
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
        const result = await rpc.save({
          id,
          name: name.trim(),
          baseURL: baseURL.trim(),
          ...(apiKey?.trim() ? { apiKey: apiKey.trim() } : {}),
          models,
        })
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

        const lines = providers.map((provider) =>
          `${provider.name} (${provider.id})\n  ${provider.baseURL}\n  ${provider.modelCount} models`,
        )
        await context.ui.dialog.alert({ title: `${providers.length} custom providers`, message: lines.join("\n\n") })
      } catch (error) {
        await context.ui.dialog.alert({ title: "Could not list providers", message: errorMessage(error) })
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

        const result = await rpc.remove({ id }) as { removed: boolean }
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
          { title: "Remove custom provider", value: "remove", description: "Remove a provider and its models" },
        ],
      })
      if (action === "add") await addProvider()
      if (action === "list") await showProviders()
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
            await openManager()
          },
        },
      ],
      bindings: ["opencode-provider-manager.open"],
    }))
  },
})
