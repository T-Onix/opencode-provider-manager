![Provider Manager](image.png)

Add custom OpenAI-compatible providers to OpenCode from the TUI. No `opencode.json` editing required.

## Features

- Add custom OpenAI-compatible providers with a name, base URL, API key, and discovered models.
- Pick models from a scrollable, searchable multi-select list.
- Import and export providers, including API keys and model names, as JSON, CSV, or env.
- List and remove managed providers.
- Sync providers across OpenCode locations so custom models appear in `/models` immediately.

## Install

- Recommended

```sh
opencode plugin add github:T-Onix/opencode-provider-manager
```

- From a clone of this repo:

```sh
git clone https://github.com/T-Onix/opencode-provider-manager
cd opencode-provider-manager
./install.sh
```

Then restart OpenCode and run:

```text
/provider
```

## Usage

1. Run `/provider` and pick **Add custom provider**.

   ![Provider Manager menu](screenshots/1.png)

2. Enter a provider name, an optional provider ID, and the base URL, for example `https://api.example.com/v1`.

   ![Base URL prompt](screenshots/3.png)

3. Paste an API key, or leave it empty for endpoints without auth.

   ![API key prompt](screenshots/2.png)

4. Pick models from the endpoint's `GET <baseURL>/models` response. Type to filter, press Enter to select models, then choose **Done** (or press Esc to save the current selection) when finished. **Add all models** selects every discovered model. If discovery fails, enter model IDs manually as a comma-separated list and the provider is still saved.

   ![Model selection](screenshots/4.png)

5. Review and save. Open `/models` to select a custom model.

   ![Save confirmation](screenshots/5.png)

`/provider` also lists, imports, exports, and removes providers. Providers are stored in OpenCode plugin storage, not `opencode.json`.

## Import and Export

Use `/provider` → **Export providers** to save managed providers and their API keys as JSON, CSV, or env. Exports include provider names, IDs, base URLs, model lists, and API keys.

Use `/provider` → **Import providers** to load any of those formats. `.json`, `.csv`, and `.env` files are detected by extension; other extensions let you pick the format. Imported providers replace managed providers with the same ID. IDs already used by another OpenCode provider and invalid entries are skipped and reported.

### JSON

An array of providers, or an object with a `providers` array:

```json
[
  {
    "id": "custom-foo",
    "name": "Foo",
    "baseURL": "https://api.foo.example/v1",
    "apiKey": "sk-example",
    "models": [
      { "id": "foo-chat", "name": "Foo Chat" },
      { "id": "foo-fast", "name": "Foo Fast" }
    ]
  }
]
```

### CSV

One row per model, with provider columns repeated:

```csv
id,name,baseURL,apiKey,modelId,modelName
custom-foo,Foo,https://api.foo.example/v1,sk-example,foo-chat,Foo Chat
custom-foo,Foo,https://api.foo.example/v1,sk-example,foo-fast,Foo Fast
```

CSV imports also accept quoted fields, CRLF line endings, and headers such as `provider_id`, `base_url`, `api_key`, `model_id`, and `model_name`.

### Env

Each provider is a `PREFIX_*` block. The prefix is derived from the provider ID on export.

```sh
CUSTOM_FOO_ID=custom-foo
CUSTOM_FOO_NAME=Foo
CUSTOM_FOO_BASE_URL=https://api.foo.example/v1
CUSTOM_FOO_API_KEY=sk-example
CUSTOM_FOO_MODELS='[{"id":"foo-chat","name":"Foo Chat"},{"id":"foo-fast","name":"Foo Fast"}]'
```

Env imports support single-quoted, double-quoted, and unquoted values, comments, and an optional `export ` prefix. `CUSTOM_FOO_MODELS` accepts a JSON array or comma-separated model IDs. Unrelated env variables are ignored. If `_ID` is omitted, the provider ID is derived from the prefix.

## Security

- API keys are stored in local plugin storage and passed to OpenCode's provider runtime as `settings.apiKey`. This storage is not encrypted.
- Export files contain API keys in plaintext and are written with owner-only permissions (`0600`). Keep them private and delete them when no longer needed.
- Model discovery runs in the local TUI process, not through a server RPC. Redirects are blocked so the key is not forwarded to another host, and response bodies are never included in errors.
- The TUI asks for confirmation before sending a key to a non-local plain-HTTP endpoint.

## Limitations

- OpenAI-compatible Chat Completions only. Bearer-token auth only.
- Most `/models` endpoints do not report context size, pricing, or capabilities, so models use OpenCode's generic defaults.
- The endpoint should return an OpenAI-style `data` or `models` array. If it does not, you can enter model IDs manually after discovery fails.

## Uninstall

```sh
opencode plugin remove github:T-Onix/opencode-provider-manager
```

If you installed with `./install.sh`, run `./uninstall.sh` instead.

Remove providers with `/provider` before uninstalling if you also want their stored API keys deleted. Uninstalling leaves provider records in plugin storage.

## Development

Requires Node.js with TypeScript stripping support (Node 26+ is tested).

```sh
npm test
```

## Compatibility

Requires the OpenCode V2 plugin API (`@opencode/plugin`).
