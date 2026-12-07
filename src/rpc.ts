import { Rpc } from "@opencode/plugin/rpc"

const emptyObject = {
  type: "object",
  additionalProperties: false,
} as const

const modelSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
  },
  required: ["id", "name"],
  additionalProperties: false,
} as const

export const ProviderManagerRPC = Rpc.define({
  id: "opencode-provider-manager",
  methods: {
    save: {
      input: {
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          baseURL: { type: "string" },
          apiKey: { type: "string" },
          models: { type: "array", items: modelSchema },
        },
        required: ["id", "name", "baseURL", "models"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          id: { type: "string" },
          modelCount: { type: "integer" },
        },
        required: ["id", "modelCount"],
        additionalProperties: false,
      },
    },
    list: {
      input: emptyObject,
      output: {
        type: "object",
        properties: {
          providers: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                name: { type: "string" },
                baseURL: { type: "string" },
                modelCount: { type: "integer" },
              },
              required: ["id", "name", "baseURL", "modelCount"],
              additionalProperties: false,
            },
          },
        },
        required: ["providers"],
        additionalProperties: false,
      },
    },
    remove: {
      input: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { removed: { type: "boolean" } },
        required: ["removed"],
        additionalProperties: false,
      },
    },
  },
  events: {},
})
