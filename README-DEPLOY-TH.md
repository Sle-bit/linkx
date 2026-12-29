# MetaPages Salepage Studio & Pixel Hub

## Project package
This is the extracted web application source package. It is a Vite + TypeScript application using Firebase Authentication and Cloud Firestore. It is **not** a Google Apps Script package.

## Requirements
- Node.js 22 or newer
- npm
- Access to the Firebase project configured in `firebase-applet-config.json`

## Run locally
```bash
npm install
npm run dev
```
Open the local URL printed by Vite (normally http://localhost:3000).

## Build for hosting
```bash
npm install
npm run build
npm run preview
```
The deployable static files are generated in `dist/`.

## Firebase setup required before production
1. Confirm that the Firebase project in `firebase-applet-config.json` belongs to you and is active.
2. In Firebase Authentication, enable the sign-in methods used by the app and configure authorized domains.
3. Verify the admin email configured in `src/firebase.ts` and `firestore.rules`. Replace it if it is not your intended admin account.
4. Deploy `firestore.rules` to the exact Firestore database configured by the app.
5. Review all collections, public order-creation rules, admin access and personal-data handling before accepting real customer orders.
6. Configure OAuth consent / Google sign-in authorized domains if Google sign-in is used.
7. Configure Firebase Hosting or another static host to serve the contents of `dist/` with SPA fallback to `index.html`.

## Important production notes
- The application source contains example order entries, event counters/logs, and preset Pixel IDs. Treat these as demo/default values; replace or remove them before real advertising or order processing.
- The Firebase config contains a client API key. Firebase web API keys are not server secrets, but access must be protected by Authentication and Firestore Security Rules.
- Do not put a Meta Conversions API access token in browser code. Use a trusted server-side environment for CAPI.
- A successful frontend build does not verify Firebase permissions, authentication, live Pixel delivery, checkout behavior, or production readiness.

## Google Apps Script
This package currently depends on Vite, TypeScript, Firebase and XR Blocks. It cannot be deployed directly as a Google Apps Script Web App without a separate port/rewrite.
