# VoiceTranscribe

Local, on-device transcription for Discord voice messages, shown right under the message.

- **Nothing leaves your machine.** Audio is downloaded from Discord, decoded in the renderer, and
  transcribed in Discord's main process by a local CPU model.
- **Transcribed once per voice note.** The transcript is saved in IndexedDB by attachment id, so
  showing it again, even after restarting Discord or switching accounts, needs no download and no
  model run. The audio itself is thrown away once the transcript is saved, unless you turn on
  **Keep audio**. If transcription fails, the audio is kept so Retry doesn't download it again.
- **No API keys, no cloud, no logs.** There is no network call to any speech service.

## How it works

```
click "Transcribe"
  -> main process fetches the attachment once (Electron net.fetch, Discord CDN only)
  -> renderer decodes ogg/opus with Web Audio, resamples to 16 kHz mono Float32
  -> IPC -> native.ts (Discord main process)
  -> sherpa-onnx-node runs the chosen speech model on CPU
  -> { text } -> cached in IndexedDB (voiceTranscribe:text:<attachmentId>)
  -> audio dropped, or saved as voiceTranscribe:audio:<attachmentId> with Keep audio on
  -> UI re-renders: transcript appears under the voice message, chat reflows
```

Model load is lazy (first transcribe only) and the model is unloaded from RAM after
5 idle minutes (configurable). Idle RAM cost is 0. Both models are English only.

## Install (Windows x64, about 10 minutes)

You need [Git](https://git-scm.com/downloads) and [Node.js 22 or newer](https://nodejs.org), and the
normal Discord desktop app. Run these in PowerShell, one line at a time.

1. Get Vencord's source code. Discord will load Vencord from this folder, so keep it.

   ```powershell
   cd $HOME\Documents
   git clone https://github.com/Vendicated/Vencord
   cd Vencord
   npx --yes pnpm@12 install --frozen-lockfile
   ```

2. Download this plugin into Vencord's `userplugins` folder.

   ```powershell
   git clone https://github.com/ejux/voiceTranscribe src/userplugins/voiceTranscribe
   ```

3. Build Vencord, then download the speech engine (~25 MB) and model (71 MB).

   ```powershell
   node scripts/build/build.mjs
   node src/userplugins/voiceTranscribe/setup.mjs
   ```

4. Fully quit Discord (right-click its tray icon, **Quit Discord**), then connect it to this build.
   This downloads and runs Vencord's official installer. Existing Vencord settings are kept.

   ```powershell
   node scripts/runInstaller.mjs -- --install --branch stable
   ```

5. Open Discord, go to User Settings > Vencord > Plugins, and turn on **VoiceTranscribe**.

If a Discord update removes Vencord, repeat step 4.

`setup.mjs` only writes to `%APPDATA%\Vencord\voiceTranscribe\`. For the larger Parakeet TDT 0.6B v2
model (661 MB), run it again with `parakeet` at the end, then pick it under **Speech model** in the
plugin settings.

### Installing with Claude Code

Paste this:

> Install this Vencord plugin for me: https://github.com/ejux/voiceTranscribe. Read the source files
> first and tell me if anything looks unsafe. Then follow the Install section of its README.

Notes for the assistant:

- Check for an existing Vencord source checkout before cloning a new one. If there is one, update it
  only if it has no local changes.
- Every folder in `src/userplugins` must be a plugin, or the build fails. Prefix others with `_`.
- Get the user's OK before the downloads in step 3 and before step 4, which changes their Discord
  install. The user must quit Discord themselves.
- If your app is sandboxed, run `setup.mjs` in the user's own terminal so the files land in the real
  `%APPDATA%`.
- Success is: the build exits with 0, `setup.mjs` prints "Done.", and the installer prints "Success!".
- These steps don't cover Vesktop or Discord in a browser.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| Speech model | Peel Listen 1 | Which model transcribes. Each needs its own download first. |
| Threads | 6 | CPU threads for inference (1–32). Peel Listen 1 uses at most 2, because more slow it down. |
| Unload after idle minutes | 5 | Free the model from RAM after this many idle minutes. 0 = keep loaded until Discord quits. |
| Keep audio | Off | Also save the downloaded audio after a note is transcribed. |
| Animations | On | Animate opening and closing transcripts. |

## Test checklist

1. Open a chat with a voice message. Under it there should be a small "Transcribe" row.
2. Click it: `Fetching voice note…` → `Preparing audio…` → `Transcribing…` → transcript box.
3. Hover the message: Discord's hover toolbar shows a **Copy voice note** button next to the other actions.
4. Click **Hide**, then **Show transcription** — no network, no spinner, instant. The reveal
   shimmer only plays the first time a note is ever transcribed, never on re-show or restart.
5. Scroll away and back, or restart Discord — cached transcripts show "Show transcription" without
   touching the model.
6. Watch the Vencord console (Ctrl+Shift+I → Console) for any `VoiceTranscribe` errors.

## Troubleshooting

- **"Local speech model isn't installed yet"** — run `setup.mjs` again; check
  `%APPDATA%\Vencord\voiceTranscribe\models\` has a folder for your chosen model with 4 files.
- **"Native helper unavailable"** — `dist\patcher.js` is stale; repeat the build in step 3 and then step 4.
- **"Couldn't download the voice note (HTTP 403/404)"** — Discord attachment links expire. Scroll
  the chat or reload the message so Discord refreshes the link, then retry.
- **Button doesn't appear** — make sure the message actually is a voice message (waveform/duration
  attachment). Text-only and normal audio attachments are ignored.
- **`node` EINVAL / npm not found in setup.mjs** — run it from a normal PowerShell with Node on PATH.

## Uninstall

Disable the plugin in Vencord. To free the model + cache: delete
`%APPDATA%\Vencord\voiceTranscribe\`. To wipe transcripts/audio cache: DevTools →
Application → IndexedDB → `VencordData` → keys starting with `voiceTranscribe:`.
