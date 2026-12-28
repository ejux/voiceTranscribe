<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/title-dark.png">
    <img src="docs/media/title-light.png" alt="VoiceTranscribe" width="380">
  </picture>
</p>

<p align="center">
  <b>Read Discord voice messages instead of listening to them.</b><br>
  A Vencord plugin that turns them into text on your own PC.
</p>

<p align="center">
  <a href="#install"><b>Install</b></a> ·
  <a href="#install-with-claude-code"><b>Install with Claude</b></a> ·
  <a href="#speech-models"><b>Speech models</b></a> ·
  <a href="docs/details.md#settings"><b>Settings</b></a> ·
  <a href="docs/details.md"><b>Details</b></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/chat.png">
    <img src="docs/media/demo.webp" alt="Clicking Transcribe under a voice message slides open a card with its transcript. Hide tucks it away again." width="580">
  </picture><br>
  <sub>The real plugin interface in an example chat. The people are made up and the voice was computer-generated.</sub>
</p>

<p align="center">
  <img src="docs/media/claims.png" alt="Runs on your PC with no cloud speech service. 71 MB model that needs no graphics card. About 2 seconds for a 43-second voice note." width="100%">
</p>

<p align="center">
  <sub>*Measured on an Intel Core i9-11900K. Loading the model takes about 2 more seconds after a break.</sub>
</p>

<h2 align="center">What you get</h2>

- **One click:** press **Transcribe** under any voice message and the text slides out of it.
- **Private:** the audio is downloaded from Discord and transcribed on your PC. It isn't sent to anyone.
- **Saved:** a transcript is kept after the first time, so opening it again is instant, even after a restart.
- **Easy to copy:** hover the message and use **Copy voice note**.
- **Fits in:** the card takes its colours from your Discord theme.

<h2 align="center">What you need</h2>

- **Windows (x64)** and the normal Discord desktop app
- **[Git](https://git-scm.com/downloads)** and **[Node.js 22 or newer](https://nodejs.org)**
- **Voice messages in English.** For other languages, [use your own model](#use-your-own-model).

<h2 align="center">Install</h2>

It takes about 10 minutes. Run these in PowerShell, one line at a time.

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

3. Build Vencord.

   ```powershell
   node scripts/build/build.mjs
   ```

   Then install **one** speech model. The first time, this also downloads the speech engine (~25 MB).

   **Peel Listen 1**, 71 MB. Small and fast, so pick this if you're not sure.

   ```powershell
   node src/userplugins/voiceTranscribe/setup.mjs peel
   ```

   **NVIDIA Parakeet TDT 0.6B v2**, 661 MB. A much bigger model that uses more memory.

   ```powershell
   node src/userplugins/voiceTranscribe/setup.mjs parakeet
   ```

4. Fully quit Discord (right-click its tray icon, **Quit Discord**), then connect it to this build.
   This downloads and runs Vencord's official installer. Existing Vencord settings are kept.

   ```powershell
   node scripts/runInstaller.mjs -- --install --branch stable
   ```

5. Open Discord, go to User Settings > Vencord > Plugins, and turn on **VoiceTranscribe**.

If a Discord update removes Vencord, repeat step 4. For anything else, see
[troubleshooting](docs/details.md#troubleshooting).

<h2 align="center">Speech models</h2>

Run these in your `Vencord` folder. With one model installed, the plugin uses it automatically. With
more than one, choose under **Speech model** in the plugin settings.

| I want to | Command |
|---|---|
| Add or switch to Peel Listen 1 | `node src/userplugins/voiceTranscribe/setup.mjs peel` |
| Add or switch to Parakeet | `node src/userplugins/voiceTranscribe/setup.mjs parakeet` |
| Remove Peel Listen 1 | `node src/userplugins/voiceTranscribe/setup.mjs remove peel` |
| Remove Parakeet | `node src/userplugins/voiceTranscribe/setup.mjs remove parakeet` |
| See what's installed | `node src/userplugins/voiceTranscribe/setup.mjs list` |

If it says a model is in use, click **Unload model now** in the plugin settings and try again.

### Use your own model

1. Find one on Hugging Face:
   **[English models](https://huggingface.co/models?library=sherpa-onnx&pipeline_tag=automatic-speech-recognition&language=en&sort=trending)** ·
   **[all languages](https://huggingface.co/models?library=sherpa-onnx&pipeline_tag=automatic-speech-recognition&sort=trending)** ·
   **[more that usually fit](https://huggingface.co/models?search=sherpa-onnx+transducer)**
2. Open its **Files** tab and check that it has:
   - three `.onnx` files with `encoder`, `decoder` and `joiner` in their names
   - a `tokens.txt` in the same folder
   - no "streaming" in its name, because those don't work here
3. Install it with its name from the top of the page:

   ```powershell
   node src/userplugins/voiceTranscribe/setup.mjs custom owner/model
   ```

Not every search result fits. The command checks the files and tests the model before installing it, and
tells you if it won't work. If the model has several versions, it lists the folder names to add at the
end. You can have one custom model at a time. To remove it, use `remove custom`.

Whisper models don't work. The model has to be public and made for 16 kHz audio, and some write in
all capitals without punctuation.

<h2 align="center">Install with Claude Code</h2>

Paste this:

> Install this Vencord plugin for me: https://github.com/ejux/voiceTranscribe. Read the source files
> first and tell me if anything looks unsafe. Then follow the Install section of its README and the notes
> for AI assistants in docs/details.md.

---

<p align="center">
  <a href="docs/details.md#how-it-works"><b>How it works</b></a> ·
  <a href="THIRD_PARTY.md"><b>Third-party parts</b></a> ·
  <a href="LICENSE"><b>License</b></a>
</p>

<p align="center">
  <b>AI disclosure:</b> this plugin was made with AI, including its code, text and images.<br>
  If you don't like AI, don't use it.
</p>

<p align="center">
  <sub>Released under GPL-3.0-or-later. Speech model: <a href="https://huggingface.co/BananaPeelLabs/peel-listen-1">Peel Listen 1</a> by Banana Peel Labs. Not affiliated with Discord or Vencord. Client mods are against Discord's terms, so use it at your own risk.</sub>
</p>
