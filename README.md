# ZonicPlay — production-ready streaming frontend

ZonicPlay is a React + Vite frontend with an Express API for discovery, search, media details, mirror resolution, and direct/HLS stream proxying. The original product purpose and browsing/playback workflow are retained.

## Requirements
- Node.js 20.19+ or 22.12+
- npm 10+

## Local development
```bash
npm install
cp .env.example .env
# Add GEMINI_API_KEY only if using the optional Gemini-powered features.
npm run dev
```

## Production build and start
```bash
npm install
npm run build
NODE_ENV=production npm run start
```
The Express server serves the built `dist/` directory and the API from the same origin. Set `PORT` to the port supplied by your hosting provider.

## Environment
- `PORT`: HTTP port (defaults to `3000`).
- `GEMINI_API_KEY`: optional; only needed for AI-backed features that use Gemini.
- `APP_URL`: optional deployment URL for integrations that need an absolute app URL.

## Deployment notes
- Deploy the whole project, including `server/` and `src/`; do not deploy only `dist/`, because playback proxy and API endpoints run in Express.
- Use a Node hosting service that supports a long-running Express process and outbound HTTPS requests.
- Configure a persistent domain and HTTPS at the hosting provider/reverse proxy.
- Third-party mirror availability, embedding policy, geo restrictions, browser codec support, and upstream CORS are controlled by those providers and cannot be guaranteed by this app. The player automatically tries the configured proxy fallback for supported direct streams and lets viewers switch mirrors.
- Only access and stream content you are authorized to view.

## Project structure
- `src/`: React UI and components.
- `server.ts`: Express API, source discovery, and stream proxy routes.
- `server/mirror-engine.ts`: isolated mirror health-check and ranking engine. Its provider ordering/ranking semantics are preserved.
- `dist/`: generated production frontend (created by `npm run build`).
