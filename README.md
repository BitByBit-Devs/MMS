# FFIM MMS

The app is in **`frontend/mmsfrontend`**: the site, its API (one Vercel function) and the docs.

```
cd frontend/mmsfrontend
npm install
npm run dev
```

- Setup, Vercel settings and demo mode: [frontend/mmsfrontend/docs/SETUP.md](frontend/mmsfrontend/docs/SETUP.md)
- How to use it: [frontend/mmsfrontend/README.md](frontend/mmsfrontend/README.md)
- API for other apps (like Gather): [frontend/mmsfrontend/docs/API.md](frontend/mmsfrontend/docs/API.md)

On Vercel, set **Root Directory** to `frontend/mmsfrontend`. The build goes to `dist`.

`backend/` (the old Express server) and `frontend/_old-mmsfrontend/` (the old React app) are the previous version and aren't used.
