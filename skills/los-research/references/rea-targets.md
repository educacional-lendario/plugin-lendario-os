# Which route for each target

Tool names come from REA 7.2.0. The connected schema or `--help` wins over this page. In the terminal, use the same name with hyphens when `rea --help` lists it. Use absolute paths.

Identify the file first with `file <path>`. An extension can lie.

## Applications and packages

| Target | Start with | Then |
|---|---|---|
| Electron app, ASAR, JavaScript folder | `analyze_javascript_application` | Routes, modules and handlers that match the question |
| Electron app, to know whether the main process can be observed | `inspect_electron_fuses` | `list_electron_targets` for an app the person opened |
| ZIP, IPA, MSIX, DMG, PyInstaller | `open_binary` | `inspect_artifact` for the inventory, then the inner layer |
| Bun or Deno executable | `open_binary`, `inspect_artifact` | Extract the modules and analyse the JavaScript |
| Android APK | `inspect_android_package` | Classes, methods and references that match the question |
| Apple resources: plist, interface, assets | `open_bundle_resources` | The specific resource tool |
| .NET assembly | `inspect_managed_artifact` | Compare members between versions |
| WebAssembly | `inspect_wasm_artifact` | Compare imports and exports |
| Native program | `open_binary` | Text, names and references first. Decompile only the chosen functions. Needs an engine such as Ghidra |
| Firmware | `inspect_firmware_regions` | `extract_firmware` into a new folder, when asked. Needs Binwalk or Unblob on Linux |

Terminal examples:

```
rea analyze-javascript-application /absolute/path/app.asar --json > app.json
rea audit-release-exposure /absolute/path/MyApp.app --json > exposure.json
rea compare-artifacts '{"left":{"kind":"evidence-file","path":"old.json"},"right":{"kind":"evidence-file","path":"new.json"}}' --json
```

In a large application, first take the manifest and entry files with repeated `--source-path`, then widen. Whatever was left out is unknown, not absent.

## Web and network

| Target | Start with | Effect |
|---|---|---|
| HAR or SAZ file already saved | `inspect_web_network_capture` | None. Reads the file |
| Packet capture (pcap) | `inspect_pcap_capture` for a summary, `inspect_packet_capture` for fields | None. Needs TShark |
| Page open in the person's browser | `list_browser_targets` | Reads a real session. Needs a yes |
| Page the agent must drive | `capture_browser_scenario` with declared actions | Clicks and sends. Needs a yes for each scenario |

- Captures carry cookies, tokens and personal data. Keep them in the temporary folder, never in the repository or chat.
- An API usually lives on another origin than the page. Before saying that an endpoint does not exist, check which origins were left out of the capture.
- An endpoint found in the code is a candidate. A recorded request is proof. Do not call it to find out.
- Never enter a password or solve a CAPTCHA. The person signs in.

## Check your own release

`rea audit-release-exposure` looks for source maps, debug files, credential markers and similar exposure in the person's own build. Run it before shipping a desktop app. It lists what was checked, not a guarantee of security. A leaked key must be revoked, since removing it from the next build does not revoke it.

## Compare two versions

1. Analyse both with the same command, options and REA version.
2. Compare the saved records, then read the changed modules that touch the question.
3. Separate a real change from a rebuild: new hashes, renamed minified symbols and moved code are noise until a behaviour differs.

## Common blocks

| What you see | What it means |
|---|---|
| Node version refused | REA needs a newer Node. Tell the person which one. Do not change their default |
| `provider_unavailable` | An engine is missing. State which question depends on it. Install only if asked |
| No REA tools in the session | The server is not registered or the client needs a restart. The command line may still work |
| The client refuses the call | A permission of the assistant. The person decides |
| Encrypted or packed target | Report it as a limit. Do not break a protection to go on |
| Only `partial` coverage | Narrow the scope, or report the facts with that limit |
