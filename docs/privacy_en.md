# Privacy

In effect since December 29, 2026.

This page explains what happens to your data when you use Colmena: the `colmena` command, the VS Code extension and the website. In short: Colmena has no servers, no accounts and sends no usage reports. Nobody on the project receives your code, your messages or your keys.

## Where your data goes

Colmena runs on your computer. It only sends data out in these cases, and always to the service involved, never to us:

- To the model provider you set up. That is DeepSeek by default, or OpenRouter or another compatible provider if you change `BASE_URL`. Each request carries what you write, the parts of files the agent reads, the output of the commands it runs and the images or files you attach. The model cannot work without them.
- To DeepSeek's web search and Files API, when the agent searches the web or you give it a file or an image. This only happens with `BASE_URL` set to DeepSeek.
- To the MCP connectors you add, such as GitHub, Supabase or Notion. Each one receives what the agent asks that service for.
- To npm. The command installed from npm asks the npm registry whether there is a new version. The VS Code extension downloads the `sharp` image library from there when it needs it. npm sees your IP, as with any download.
- To whatever you run. The commands, hooks and notification scripts the agent runs can connect wherever they are written to, within what the sandbox and your permissions allow.

## What stays on your computer

All of this lives in the `~/.colmena` folder and is deleted with it, except credentials kept in the system keychain:

- `settings.json`, with your settings and your API key.
- Conversations, in `projects/`, and the history of what you typed, in `history.jsonl`.
- Quality reports, in `projects/<project>/reports/`, unless you choose to keep them inside the project.
- Connector credentials. They go to the system keychain and, if there is none, to `mcp-auth`, a file only your user can read.
- Small state files, such as `files-api-cache.json` and `update-check.json`.

Your API key is only sent to the provider you set up. The sandbox hides your keys from the commands the agent runs.

## What Colmena does not do

- It sends no usage, error or performance reports. The `telemetryEnabled` option only exists so old settings files stay valid, and it has no effect.
- It has no accounts, no cookies and no identifiers for your computer.
- It does not sell data or use it to train models, because it never receives it.

## Your model provider

What you send to the model falls under your provider's privacy policy, not this one. Read it before you choose, especially if you work with other people's code or with personal data.

- DeepSeek: according to its [privacy policy](https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html), it stores and processes data in the People's Republic of China. It may use it to improve its services, and it explains how to object.
- OpenRouter: [privacy policy](https://openrouter.ai/privacy). OpenRouter sends your request to the provider of the model you choose, and that provider has its own policy.
- Another compatible provider: whichever you set up, with its own policy.

Some providers train their models on what you send them unless you opt out. If your code cannot leave your computer, use a local model with a compatible `BASE_URL`.

## The stores and the website

npm, the VS Code Marketplace and Open VSX have their own policies. VS Code has its own telemetry, which belongs to Microsoft and is set in VS Code.

The page https://digita1web.github.io/Colmena/ is static and hosted on GitHub Pages. It uses no cookies and no analytics. GitHub logs visits like any server, and the fonts load from Google Fonts, so GitHub and Google see your IP.

## Deleting your data

To delete what Colmena stored, delete the `~/.colmena` folder. If a project has a `.colmena` folder, delete that too. Remove connector credentials first from `/mcp` or the VS Code settings, or by hand in the system keychain. To delete what you sent to your model provider, ask the provider, following its policy.

## Changes

If Colmena starts handling data differently, this page changes first, in the same version, and the change is noted in `CHANGELOG.md`. The date at the top says when it last changed, and the repository history keeps every version.

## Contact

For questions, open an issue at https://github.com/digita1web/Colmena/issues. Do not paste keys or personal data in an issue, because it is public.

See also the [terms of use](terms_en.md).
