# Mochi

Mochi is an open-source AI companion and terminal tool. It pairs a voice- and screen-aware web app with **Mochi Code**—a lightweight terminal assistant and floating desktop overlay that can read your screen, run coding tasks, and drive its own on-screen cursor when you enable Pilot Mode.

## Features

- **Web App & Mobile Companion**: Chat with voice input/output, screen sharing, study tools, custom plugins, and optional cloud sync via Firebase.
- **Mochi Code CLI (`mochi`)**: Zero-dependency terminal agent connected to your local Mochi server.
- **Desktop Overlay (`mochi fly`)**: Always-on-top floating companion with screen awareness (`/screen`), an independent click-through cursor (`/cursor`), and opt-in desktop control (`/pilot`).
- **Server-Side API Keys**: All Gemini and plugin credentials stay on the server in `.env`—never exposed in the browser or stored inside the CLI.

## Prerequisites

- **Node.js 18+** (includes `npm`)
- **Python 3** with `tkinter` (only needed for the `mochi fly` desktop overlay)
- A **Gemini API key** from [Google AI Studio](https://aistudio.google.com/apikey)
- Optional: A **Firebase** project (for Google sign-in and Firestore persistence)

## Setup

1. **Clone the repository and install dependencies**

   ```bash
   git clone https://github.com/stepanyanerik39-cmyk/Mochi.git
   cd Mochi
   npm install
   ```

2. **Create your `.env` file**

   ```bash
   cp .env.example .env
   ```

   Open `.env` and set your Gemini API key:

   ```env
   GEMINI_API_KEY="your_api_key_here"
   ```

   Any optional plugin variables (`GITHUB_TOKEN`, `TELEGRAM_BOT_TOKEN`, `DISCORD_WEBHOOK_URL`, `SLACK_WEBHOOK_URL`, `NOTION_API_KEY`, `LINEAR_API_KEY`, `ROBLOX_API_KEY`, `HF_API_KEY_ID`, `HF_API_KEY_SECRET`) can be filled in if you enable those integrations, or left blank.

3. **Configure Firebase (for sign-in and saved data)**

   Copy the example config and fill in your own Firebase web app settings:

   ```bash
   cp firebase-applet-config.example.json firebase-applet-config.json
   ```

   If you deploy `firestore.rules`, replace `admin@example.com` in `firestore.rules` (and `security_spec.md`) with your own verified admin email.

## Running Mochi

Start the development server (runs both the Express API and Vite frontend on port `3000`):

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Building for Production

```bash
npm run build
npm run lint
```

To run the server with the built frontend, set `NODE_ENV=production` and start the server:

```bash
NODE_ENV=production npx tsx server.ts
```

*(Or run `NODE_ENV=production node server.ts` on Node.js 22.6+ with native TypeScript execution.)*

## Using Mochi Code (Terminal & Desktop Overlay)

With the Mochi server running, open the **Mochi Code** tab in the web app to copy the install command for macOS/Linux or Windows. Once installed, you can run:

- `mochi` — Start the interactive terminal agent.
- `mochi fly` — Launch the floating desktop companion overlay.
- `/screen` — Share a screenshot with Mochi for context.
- `/cursor` — Toggle Mochi's independent orange desktop cursor.
- `/pilot <task>` — Run opt-in step-by-step desktop control (`Do it`, `Auto`, or `Stop` right from the popup).
- `mochi update` — Update the CLI and overlay from your configured `MOCHI_SERVER`.

You can override the target server or IPC port in your shell environment:

```env
MOCHI_SERVER="http://localhost:3000"
MOCHI_IPC_PORT="47821"
```

## Security Notes

- Never commit `.env`, `firebase-applet-config.json`, or any API tokens. They are already listed in `.gitignore`.
- All API calls to Gemini and third-party integrations go through server-side routes in `server.ts` and `pluginRoutes.ts`.
- Desktop control (`/pilot`) is opt-in and runs with a visible cursor and immediate stop controls.

## License

Add your preferred open-source license (for example, MIT) before publishing.
