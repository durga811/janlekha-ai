# janLekha

A fictional census workspace for enumerators. Each member has ten questionnaire fields and can use a live AI interview, a QR interview, a recorded clip, or manual entry. The enumerator reviews every member before submitting the household.

The **Rooted India — Voices of Diversity** theme uses the India-map voice mark and a transparent enumerator illustration. Its Manrope and Noto fonts are bundled with the app.

## Evaluation quick start

```sh
docker compose up --build
```

Open **http://localhost:3000** and select **Sign in** with the prefilled public demo account. No `.env` file or API keys are required. Open **Behera household · HH-004** to try manual entry, member approval, and household submission. The bundled households are fictional. Live, QR, and recorded interviews require provider keys and are disabled in the key-free Docker setup.

The hosted demo at [janlekha-ai.experiship.com](https://janlekha-ai.experiship.com) uses the same prefilled sign-in and has voice enabled. Each browser starts with its own sample workspace. Use fictional answers when trying a voice or recorded interview.

## Run locally

Use Node.js 24 LTS and npm.

```sh
npm ci
npm run dev
```

Open the Vite URL shown in the terminal, usually **http://localhost:5173**. The demo email and password are both **hack@janlekha.com**. Open **Das household · HH-002** to try a five-member household, or **Behera household · HH-004** for a one-member submission.

Add members with a nickname and mark one member as the head of household. Scroll the member tabs to switch between people. Tabs keep their short names, and the full name appears in the questionnaire.

For live voice, use the existing provider values in `.env` or copy `.env.example` and fill in the LiveKit Cloud, Sarvam and Gemini keys. With those credentials, `npm run dev` starts the web app, API and voice worker together.

Use `npm run dev -- --web-only` if you run the worker separately. Start or restart a standalone worker with `npm run agent`. If an interview times out, select **Reconnect** after the worker is running to retry with the same saved answers.

In the household workspace, choose a member, select the interview language, and open **Live AI interview**. Shubha is the interviewer. Give consent before starting the microphone. For example, Suresh Das can say he is 45, is the head of his household, reports male, is married, speaks Odia as his mother tongue and completed primary school. Confirm the spoken summary, then review the answers in the form.

Manual entry works with no provider credentials. It requires connectivity to the app server. QR links work in another browser profile on localhost for development. A phone needs a reachable HTTPS origin to open the app and use its microphone.

Shubha can switch among English, Hindi, Hinglish, and Odia when the respondent asks, and reads back answers in the current interview language. The form saves answers in English and uses Latin letters for names. The mother-tongue field suggests the 22 Scheduled Languages and English and accepts other entries.

Each QR invitation opens a separate room for one respondent and Shubha. By default the QR can be scanned for 15 minutes. After scanning, the respondent has 15 minutes to start a 30-minute call. Reconnecting keeps the original call deadline and saved answers.

Recorded interviews run up to 15 minutes. Select **Stop and process** to send the clip to Sarvam Batch and generate a preview. Continue other work while the dashboard tracks progress. Open the recording when it shows **Ready to apply**, check the proposed answers, and select **Apply & edit**. This keeps the answers in SQLite and opens the editable form.

Open each member’s tab to share or reopen their QR invitation, continue their interview, or review their answers. To change collection methods, select **Switch collection method** in the active session. Use **Save draft** for partial edits and **Approve member** when review is complete. Once every member is approved and their sessions have ended, **Confirm submission** appears in the household.

Use these commands to serve the built app and API from the same port.

```sh
npm run build
npm start
```

The default API port is 3000 and the SQLite file is `data/janlekha.db`. Only the Fastify process opens SQLite. When using `npm start`, run `npm run agent` in a second terminal for live voice. The agent uses the authenticated internal API. The worker and API use `AGENT_API_SECRET` when set, or derive a shared key from the LiveKit secret locally.

## Railway setup

Run two services from this repository in the same Railway environment. Set `RAILPACK_NODE_VERSION=24` and `RAILPACK_NO_SPA=true` on both. Use Railpack and `npm run build` to build the browser assets.

| Service | Start command | Settings |
| --- | --- | --- |
| `web` | `npm start` | Set `HOST=::`, `PORT=3000`, `NODE_ENV=production`, and `DEMO_MODE=true`. Attach a volume at `/data` and set `DATABASE_PATH=/data/janlekha.db`. Use one replica. Set the health check to `/api/health`. |
| `worker` | `npm run agent` | Set `AGENT_API_URL=http://${{web.RAILWAY_PRIVATE_DOMAIN}}:${{web.PORT}}`. Run one worker initially. |

Set the same LiveKit, Sarvam, Gemini and `AGENT_API_SECRET` values on both services. If the local and Railway workers use the same LiveKit Cloud project, set a separate shared `AGENT_NAME` such as `janlekha-railway` on both Railway services. Generate a public Railway domain for `web` and set `PUBLIC_ORIGIN` to the HTTPS address you intend to share. Share the web URL for enumerator testing, or share a member's generated QR link for a citizen interview.

Check microphone permission and audio on another device, then save and approve a fictional interview. Verify that the saved answers survive a web-service redeploy. Apply recording previews before redeploying since previews are held in memory.

[Railway domains and private networking](https://docs.railway.com/networking/domains/working-with-domains) · [Railway volumes](https://docs.railway.com/volumes) · [Railpack Node.js settings](https://railpack.com/languages/node/)

## Verify

```sh
npm test
npm run build
```

The audio smoke test sends generated fictional speech over actual LiveKit Cloud audio tracks. It checks agent audio, consent, capture, read-back, persistence, a manual correction, and approval. Run it with the worker active and the main API stopped, so the test can start its own temporary in-memory API on the configured port. The test makes short calls to configured providers.

```sh
npm run test:voice -- en-IN hi-IN hi-IN-x-hinglish od-IN
npm run test:voice -- --qr
```

## Provider choices

The LiveKit Node agent uses Sarvam Saaras v3 for live recognition and Bulbul v3 for speech. Recorded interviews use Saaras v4 Batch with speaker labels. Gemini 3.1 Flash-Lite generates structured proposals with verbatim evidence. The answer service validates proposed values, rejects stale revisions, and tracks conflicts for review. The app keeps recording previews temporarily in memory until they are applied, cancelled or expired.

- [LiveKit Sarvam STT plugin](https://docs.livekit.io/agents/models/stt/sarvam/)
- [LiveKit Sarvam TTS plugin](https://docs.livekit.io/agents/models/tts/sarvam/)
- [Sarvam language and model documentation](https://docs.sarvam.ai/api/getting-started/models)
- [Gemini 3.1 Flash-Lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite)
