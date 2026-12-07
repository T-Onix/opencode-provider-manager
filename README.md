# opencode-provider-manager

![Provider Manager](image.png)

Add custom OpenAI-compatible providers to OpenCode from the TUI. No `opencode.json` editing

## Install

- Recommended
```sh
opencode plugin add github:T-Onix/opencode-provider-manager
```

- from clone of this repo:

```sh
git clone https://github.com/T-Onix/opencode-provider-manager
cd opencode-provider-manager
./install.sh
```

- Then run:

```text
/provider
```

## Usage

1. Run `/provider` and pick **Add custom provider**

   ![Provider Manager menu](screenshots/1.png)

2. Enter a provider name, then the base URL, for example `https://api.example.com/v1`

   ![Base URL prompt](screenshots/3.png)

3. Paste an API key, or leave it empty for endpoints without auth

   ![API key prompt](screenshots/2.png)

4. Pick models from the endpoint's `GET <baseURL>/models` response. Enter `*` for all models, or a comma-separated list of exact IDs

   ![Model selection](screenshots/4.png)

5. Review and save

   ![Save confirmation](screenshots/5.png)

`/provider` also lists and removes providers. Providers are stored in OpenCode plugin storage, not `opencode.json`

## Security

- API keys are stored in local plugin storage and passed to OpenCode's provider runtime as `settings.apiKey` This storage is not encrypted.
- Model discovery runs in the local TUI process, not through a server RPC. Redirects are blocked so the key is not forwarded to another host, and response bodies are never included in errors.
- The TUI asks for confirmation before sending a key to a non-local plain-HTTP endpoint.

## Limitations

- OpenAI-compatible Chat Completions only. Bearer-token auth only.
- Most `/models` endpoints do not report context size, pricing, or capabilities, so models use OpenCode's generic defaults.
- The endpoint must return an OpenAI-style `data` or `models` array.

## Uninstall

```sh
opencode plugin remove github:T-Onix/opencode-provider-manager
```

If you installed with `./install.sh`, run `./uninstall.sh` instead

Remove providers with `/provider` before uninstalling if you also want their stored API keys deleted. Uninstalling leaves provider records in plugin storage

## Compatibility

Requires the OpenCode V2 plugin API (`@opencode/plugin`)
