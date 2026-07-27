# Haile-Manas Academy Library — Digital Library Management System

A lightweight, no-build digital library system: catalog search, borrowing,
reservations, favorites, and role-based dashboards for **Students, Teachers,
Librarians, and Administrators**. Deploys straight to GitHub Pages — no
terminal, no `npm install`, no build step.

## File structure

```
index.html        Homepage (hero, featured books)
library.html       Full catalog with search, filters, and book details
login.html         Sign in (email/password + SSO hooks)
dashboard.html     Role-aware dashboard shell
style.css          All styles (design tokens at the top of the file)
script.js          Data layer, auth layer, and all page logic (commented)
books.json         Seed catalog data
images/            logo.png, favicon.png, and the Academy's own campus photos
```

## Branding

The site uses Haile-Manas Academy's real logo and campus photography:
`images/logo.png` (full color wordmark), `images/favicon.png` (browser tab
icon, cropped from the logo mark), `images/campus-front.jpg` (hero
background), `images/campus-aerial.jpg` (homepage), and
`images/students-tablets.jpg` (homepage and sign-in page). Swap any of these
files for updated photography at any time — every reference is a plain
`<img>` tag, so nothing else needs to change. The color palette in
`style.css` (`--gold` for the Academy's brown, `--teal` for the Academy's
blue) is sampled directly from the logo; adjust those two variables if the
brand palette is ever refreshed.

## Run it locally

Because the app loads `books.json` with `fetch()`, opening `index.html`
directly from disk (`file://`) will be blocked by the browser's CORS rules.
Serve the folder over HTTP instead — any of these work:

```
python3 -m http.server 8080
# or
npx serve .
```

Then visit `http://localhost:8080`.

## Deploy to GitHub Pages

1. Create a new GitHub repository and push these files to the root of the
   `main` branch (no `src/` folder, no build step needed).
2. In the repo, go to **Settings → Pages**, set **Source** to `main` /
   `(root)`, and save.
3. Your site will be live at `https://<username>.github.io/<repo>/` within a
   minute or two.

## Demo accounts

The first time the app runs it seeds four accounts (password for all of
them: `Password123!`):

| Role         | Email                              |
|--------------|-------------------------------------|
| Student      | student@hmacademy.org           |
| Teacher      | teacher@hmacademy.org           |
| Librarian    | librarian@hmacademy.org         |
| Administrator| admin@hmacademy.org             |

Change `CONFIG.schoolDomain` in `script.js` to your real school's domain
before launch, and remove or change the demo accounts from the **Manage
Users** panel once real accounts are provisioned.

## How data is stored today

Everything (books, users, borrow records, reservations, settings) lives in
one JSON blob in the browser's `localStorage`, managed entirely through the
`DB` object at the top of `script.js`. No page ever touches `localStorage`
directly — every read and write goes through a named function like
`DB.borrowBook()` or `DB.getUsers()`. That's deliberate: it means the entire
app can be pointed at a real database by editing the *inside* of those
functions only, without touching any HTML or page logic.

Multiple browser tabs on the same device stay in sync automatically (the app
listens for storage changes and re-renders). This is a stand-in for the
real-time sync a production deployment would get from a real database.

## Going to production

This app is structured so the upgrade path is additive, not a rewrite:

### 1. Real database
Pick a backend with a generous free tier and no server to manage —
[Supabase](https://supabase.com) (Postgres) or [Firebase](https://firebase.google.com)
(Firestore) are the fastest fits for a static site like this one. Then, in
`script.js`, rewrite the bodies of the functions inside the `DB` object
(e.g. `getBooks`, `borrowBook`, `addUser`) to call your backend's SDK or a
`fetch('/api/...')` endpoint instead of reading/writing `localStorage`.
Every page already calls these functions by name, so no other file changes.

### 2. Real authentication (Google Workspace for Education / Microsoft 365)
`login.html` already loads the Google Identity Services script, and
`script.js` has a working `Auth.handleGoogleCredential()` handler. To turn it
on:

1. In [Google Cloud Console](https://console.cloud.google.com), create an
   OAuth 2.0 Client ID (type: Web application), and add your GitHub Pages
   URL to the authorized origins.
2. Paste the client ID into `CONFIG.googleClientId` in `script.js`.
3. That's it — the button on `login.html` will start working, matched
   against your `CONFIG.schoolDomain`.

For Microsoft 365 / Azure AD, register an app in
[Azure Portal → App registrations](https://portal.azure.com), add the
[MSAL.js](https://github.com/AzureAD/microsoft-authentication-library-for-js)
script tag to `login.html`, and replace the placeholder in
`Auth.handleMicrosoftCredential()` with the real MSAL sign-in call — the
function signature and the rest of the app stay the same.

**Important:** both handlers currently decode the identity token in the
browser, which is fine for evaluation but is not secure on its own for a
real deployment, because a client-side script can't be trusted to prove who
signed in. Before launch, send the raw ID token to a small backend endpoint,
verify its signature there against Google's/Microsoft's public keys, and
only then create the session. This is a small, well-documented step with
either provider's server-side SDK and does not require changing anything
else in this app.

### 3. Passwords, if you don't use SSO
If your school doesn't have Google Workspace or Microsoft 365, accounts can
keep using email + password as they do today, but move password
verification to your backend (steps above) and hash with a proper algorithm
such as bcrypt or Argon2 server-side, rather than the browser-side SHA-256
used here for the offline demo.

## Customizing

- **Branding & colors** — edit the `:root` variables at the top of
  `style.css`.
- **Loan rules** (loan length, per-role borrowing limits) — editable live
  from the Administrator dashboard under **System Settings**, or via
  `CONFIG` in `script.js` for the defaults new deployments start with.
- **Catalog** — edit `books.json` for the starting collection, or add titles
  from the Librarian/Administrator dashboard once the site is live.
