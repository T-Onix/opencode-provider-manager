import test from "node:test"
import assert from "node:assert/strict"
import { parseProviders, serializeProviders } from "../src/formats.ts"

const providers = [
  {
    id: "custom-alpha",
    name: 'Alpha, "Inc"',
    baseURL: "https://alpha.test/v1",
    apiKey: "sk-alpha-#1 $ecret",
    models: [
      { id: "model-a", name: "Model A, Turbo" },
      { id: "model-b", name: "Model B" },
    ],
  },
  {
    id: "custom-beta",
    name: "Beta",
    baseURL: "http://127.0.0.1:8080/v1",
    models: [{ id: "deepseek/v4", name: "DeepSeek V4" }],
  },
]

for (const format of ["json", "csv", "env"]) {
  test(`round-trips providers through ${format}`, () => {
    const content = serializeProviders(providers, format)
    assert.deepEqual(parseProviders(content, format), providers)
  })
}

test("imports quoted CSV, CRLF, and snake_case headers", () => {
  const csv = [
    "provider_id,provider_name,base_url,api_key,model_id,model_name",
    'custom-one,"One, Inc.",https://one.test/v1,key-1,model/a,"Model ""A"""',
    "custom-one,,https://one.test/v1,key-1,model/b,Model B",
    "custom-two,Two,https://two.test/v1,,model/c,Model C",
  ].join("\r\n")
  assert.deepEqual(parseProviders(csv, "csv"), [
    {
      id: "custom-one",
      name: "One, Inc.",
      baseURL: "https://one.test/v1",
      apiKey: "key-1",
      models: [
        { id: "model/a", name: 'Model "A"' },
        { id: "model/b", name: "Model B" },
      ],
    },
    {
      id: "custom-two",
      name: "Two",
      baseURL: "https://two.test/v1",
      models: [{ id: "model/c", name: "Model C" }],
    },
  ])
})

test("imports env blocks without quotes, single quotes, comments, and export prefix", () => {
  const env = [
    "# exported keys",
    "export CUSTOM_FOO_ID=custom-foo",
    "CUSTOM_FOO_NAME='Foo # One' # inline comment",
    "CUSTOM_FOO_BASE_URL=https://foo.test/v1",
    'CUSTOM_FOO_API_KEY="line\\nkey\\"quote"',
    "CUSTOM_FOO_MODELS=model-a,model-b",
  ].join("\n")
  assert.deepEqual(parseProviders(env, "env"), [
    {
      id: "custom-foo",
      name: "Foo # One",
      baseURL: "https://foo.test/v1",
      apiKey: 'line\nkey"quote',
      models: [
        { id: "model-a", name: "model-a" },
        { id: "model-b", name: "model-b" },
      ],
    },
  ])
})

test("accepts JSON object with providers array", () => {
  const content = JSON.stringify({
    providers: [
      {
        provider_id: "custom-json",
        provider_name: "JSON",
        base_url: "https://json.test/v1",
        api_key: "key",
        models: ["m1"],
      },
    ],
  })
  assert.deepEqual(parseProviders(content, "json"), [
    {
      id: "custom-json",
      name: "JSON",
      baseURL: "https://json.test/v1",
      apiKey: "key",
      models: [{ id: "m1", name: "m1" }],
    },
  ])
})

test("rejects malformed input with actionable errors", () => {
  assert.throws(() => parseProviders("{", "json"), /Invalid JSON/)
  assert.throws(() => parseProviders('"unterminated', "csv"), /unterminated quoted field/)
  assert.throws(() => parseProviders('CUSTOM_FOO_API_KEY="unterminated', "env"), /unterminated double-quoted/)
  assert.throws(() => parseProviders("FOO_API_KEY=bar", "env"), /No provider blocks/)
})
