/* ==========================================================================
   Haile-Manas Academy Library — Application Logic
   ==========================================================================
   This single file is organised into clearly separated layers so the whole
   app can be understood top-to-bottom and swapped out piece by piece:

     1. CONFIG        - constants you will change per-deployment
     2. DB LAYER       - the "database". Today it persists to localStorage.
                         Every function here maps 1:1 to a REST endpoint you
                         would call in production (see README "Going to
                         production" section). Nothing outside this layer
                         touches localStorage directly.
     3. AUTH LAYER     - session handling + SSO hooks (Google / Microsoft)
     4. UTILITIES      - toast messages, modals, SVG book covers, helpers
     5. PAGE CONTROLLERS - one init function per HTML page, auto-run at the
                         bottom of the file based on which elements exist.
   ========================================================================== */

/* ---------------------------------------------------------------------- */
/* 1. CONFIG                                                               */
/* ---------------------------------------------------------------------- */
const CONFIG = {
  schoolName: "Haile-Manas Academy",
  schoolDomain: "hmacademy.org",         // Haile-Manas Academy's official domain
  loanDays: 14,
  maxActiveLoans: { student: 3, teacher: 6, librarian: 10, admin: 10 },
  storageKey: "dlms_db_v1",
  sessionKey: "dlms_session_v1",
  defaultPassword: "Password123!",       // seed accounts only — see README

  // --- Single Sign-On -----------------------------------------------------
  // Paste your real OAuth Client IDs below to enable one-click sign-in with
  // the same accounts staff/students already use. Leave blank to keep the
  // buttons visible but informative (safe default for a fresh deployment).
  googleClientId: "",   // from Google Cloud Console (Google Workspace for Education)
  microsoftClientId: "" // from Azure AD app registration (Microsoft 365)
};

/* ---------------------------------------------------------------------- */
/* 2. DB LAYER                                                             */
/* ---------------------------------------------------------------------- */
/*
  Storage shape:
  {
    users:      [{ email, name, role, passwordHash, favorites:[bookId], createdAt }],
    books:      [{ id, title, author, category, year, isbn, description,
                    totalCopies, availableCopies, rating }],
    categories: [string],
    borrowRecords: [{ id, bookId, userEmail, issueDate, dueDate, returnDate, status }],
    reservations:  [{ id, bookId, userEmail, reservedDate, status }],
    settings: { loanDays, maxActiveLoans, schoolDomain }
  }

  PRODUCTION NOTE: to swap this for a real backend (Firebase, Supabase,
  a Node/Express API, etc.) you only need to rewrite the function bodies
  in this DB object to call `fetch('/api/...')` instead of reading/writing
  localStorage. No page code needs to change because pages only ever call
  DB.* methods.
*/
const DB = (() => {
  let state = null;
  let ready = null;

  async function sha256(text) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
  }

  function persist() {
    localStorage.setItem(CONFIG.storageKey, JSON.stringify(state));
    // Notify the current tab immediately (the native `storage` event only
    // fires in *other* tabs). Together these two mechanisms simulate the
    // real-time sync a production system would do via websockets/polling.
    window.dispatchEvent(new CustomEvent("dlms:change"));
  }

  async function seed() {
    const hash = await sha256(CONFIG.defaultPassword);
    const now = new Date().toISOString();
    state = {
      users: [
        { email: `admin@${CONFIG.schoolDomain}`, name: "Alex Morgan", role: "admin", passwordHash: hash, favorites: [], createdAt: now },
        { email: `librarian@${CONFIG.schoolDomain}`, name: "Jamie Reyes", role: "librarian", passwordHash: hash, favorites: [], createdAt: now },
        { email: `teacher@${CONFIG.schoolDomain}`, name: "Dana Whitfield", role: "teacher", passwordHash: hash, favorites: [], createdAt: now },
        { email: `student@${CONFIG.schoolDomain}`, name: "Sam Okafor", role: "student", passwordHash: hash, favorites: [], createdAt: now },
        // Fictional example showing the Academy's real student email convention
        // (first name + expected graduation year). Replace/remove before launch.
        { email: `student2028@${CONFIG.schoolDomain}`, name: "Demo Student", role: "student", passwordHash: hash, favorites: [], createdAt: now }
      ],
      books: [],
      categories: [],
      borrowRecords: [],
      reservations: [],
      settings: { loanDays: CONFIG.loanDays, maxActiveLoans: { ...CONFIG.maxActiveLoans }, schoolDomain: CONFIG.schoolDomain }
    };

    try {
      const res = await fetch("books.json");
      const books = await res.json();
      state.books = books;
      state.categories = [...new Set(books.map(b => b.category))].sort();
    } catch (e) {
      console.warn("Could not load books.json (are you serving this over http?). Starting with an empty catalog.", e);
    }
    persist();
  }

  function init() {
    if (ready) return ready;
    ready = (async () => {
      const raw = localStorage.getItem(CONFIG.storageKey);
      if (raw) {
        state = JSON.parse(raw);
      } else {
        await seed();
      }
    })();
    return ready;
  }

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  }

  function addDays(dateStr, days) {
    const d = new Date(dateStr);
    d.setDate(d.getDate() + days);
    return d.toISOString();
  }

  // ---- Books -------------------------------------------------------------
  function getBooks({ query = "", category = "", availability = "", sort = "title" } = {}) {
    let list = [...state.books];
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      list = list.filter(b => b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q) || b.isbn.includes(q));
    }
    if (category) list = list.filter(b => b.category === category);
    if (availability === "available") list = list.filter(b => b.availableCopies > 0);
    if (availability === "unavailable") list = list.filter(b => b.availableCopies === 0);

    const sorters = {
      title: (a, b) => a.title.localeCompare(b.title),
      author: (a, b) => a.author.localeCompare(b.author),
      year: (a, b) => b.year - a.year,
      rating: (a, b) => b.rating - a.rating
    };
    list.sort(sorters[sort] || sorters.title);
    return list;
  }
  function getBook(id) { return state.books.find(b => b.id === id) || null; }

  function addBook(data) {
    const book = { id: uid("bk"), availableCopies: Number(data.totalCopies), rating: 0, ...data };
    state.books.push(book);
    if (!state.categories.includes(book.category)) state.categories.push(book.category);
    persist();
    return book;
  }
  function updateBook(id, patch) {
    const b = getBook(id);
    if (!b) throw new Error("Book not found.");
    Object.assign(b, patch);
    persist();
    return b;
  }
  function deleteBook(id) {
    state.books = state.books.filter(b => b.id !== id);
    persist();
  }
  function getCategories() { return [...state.categories].sort(); }
  function addCategory(name) {
    if (name && !state.categories.includes(name)) { state.categories.push(name); persist(); }
  }

  // ---- Users ---------------------------------------------------------------
  function getUsers() { return [...state.users]; }
  function getUserByEmail(email) { return state.users.find(u => u.email.toLowerCase() === String(email).toLowerCase()) || null; }

  async function addUser({ email, name, role, password }) {
    if (getUserByEmail(email)) throw new Error("A user with this email already exists.");
    const passwordHash = await sha256(password || CONFIG.defaultPassword);
    const user = { email: email.toLowerCase(), name, role, passwordHash, favorites: [], createdAt: new Date().toISOString() };
    state.users.push(user);
    persist();
    return user;
  }
  function updateUser(email, patch) {
    const u = getUserByEmail(email);
    if (!u) throw new Error("User not found.");
    Object.assign(u, patch);
    persist();
    return u;
  }
  function deleteUser(email) {
    state.users = state.users.filter(u => u.email.toLowerCase() !== email.toLowerCase());
    persist();
  }
  async function verifyLogin(email, password) {
    const u = getUserByEmail(email);
    if (!u) return null;
    const hash = await sha256(password);
    return hash === u.passwordHash ? u : null;
  }
  async function setPasswordHashOnly(email) {
    // Used when provisioning an account via SSO (no password needed locally).
    return sha256(uid("sso") + Date.now());
  }

  // ---- Borrowing -----------------------------------------------------------
  function activeLoansCount(email) {
    return state.borrowRecords.filter(r => r.userEmail === email && r.status === "active").length;
  }
  function getAllRecords() { return [...state.borrowRecords].sort((a, b) => new Date(b.issueDate) - new Date(a.issueDate)); }
  function getUserRecords(email) { return getAllRecords().filter(r => r.userEmail === email); }
  function getUserActiveLoans(email) { return getUserRecords(email).filter(r => r.status === "active" || r.status === "overdue"); }

  function refreshOverdueStatuses() {
    const today = new Date();
    let changed = false;
    state.borrowRecords.forEach(r => {
      if (r.status === "active" && new Date(r.dueDate) < today) { r.status = "overdue"; changed = true; }
    });
    if (changed) persist();
  }

  function borrowBook(bookId, email) {
    const book = getBook(bookId);
    const user = getUserByEmail(email);
    if (!book || !user) throw new Error("Book or user not found.");
    if (book.availableCopies < 1) throw new Error("No copies available. Try reserving this title instead.");
    const cap = state.settings.maxActiveLoans[user.role] ?? 3;
    if (activeLoansCount(email) >= cap) throw new Error(`You've reached your borrowing limit of ${cap} books.`);
    const record = {
      id: uid("rec"), bookId, userEmail: email,
      issueDate: new Date().toISOString(),
      dueDate: addDays(new Date().toISOString(), state.settings.loanDays),
      returnDate: null, status: "active"
    };
    state.borrowRecords.push(record);
    book.availableCopies -= 1;
    persist();
    return record;
  }

  function returnBook(recordId) {
    const record = state.borrowRecords.find(r => r.id === recordId);
    if (!record) throw new Error("Borrow record not found.");
    if (record.status === "returned") throw new Error("This book has already been returned.");
    record.status = "returned";
    record.returnDate = new Date().toISOString();
    const book = getBook(record.bookId);
    if (book) book.availableCopies = Math.min(book.totalCopies, book.availableCopies + 1);
    persist();
    return record;
  }

  // ---- Reservations ----------------------------------------------------------
  function getPendingReservations() { return state.reservations.filter(r => r.status === "pending").sort((a, b) => new Date(a.reservedDate) - new Date(b.reservedDate)); }
  function getUserReservations(email) { return state.reservations.filter(r => r.userEmail === email); }

  function reserveBook(bookId, email) {
    const book = getBook(bookId);
    if (!book) throw new Error("Book not found.");
    const existing = state.reservations.find(r => r.bookId === bookId && r.userEmail === email && r.status === "pending");
    if (existing) throw new Error("You already have a pending reservation for this title.");
    const reservation = { id: uid("res"), bookId, userEmail: email, reservedDate: new Date().toISOString(), status: "pending" };
    state.reservations.push(reservation);
    persist();
    return reservation;
  }

  function approveReservation(id) {
    const reservation = state.reservations.find(r => r.id === id);
    if (!reservation) throw new Error("Reservation not found.");
    const book = getBook(reservation.bookId);
    if (!book || book.availableCopies < 1) throw new Error("No copy is currently available to fulfil this reservation.");
    borrowBook(reservation.bookId, reservation.userEmail);
    reservation.status = "fulfilled";
    persist();
    return reservation;
  }
  function cancelReservation(id) {
    const r = state.reservations.find(r => r.id === id);
    if (!r) throw new Error("Reservation not found.");
    r.status = "cancelled";
    persist();
  }

  // ---- Favorites ---------------------------------------------------------
  function toggleFavorite(email, bookId) {
    const u = getUserByEmail(email);
    if (!u) throw new Error("User not found.");
    const i = u.favorites.indexOf(bookId);
    if (i > -1) u.favorites.splice(i, 1); else u.favorites.push(bookId);
    persist();
    return u.favorites.includes(bookId);
  }
  function getFavoriteBooks(email) {
    const u = getUserByEmail(email);
    if (!u) return [];
    return u.favorites.map(id => getBook(id)).filter(Boolean);
  }

  // ---- Settings ------------------------------------------------------------
  function getSettings() { return { ...state.settings }; }
  function updateSettings(patch) { Object.assign(state.settings, patch); persist(); return getSettings(); }

  return {
    init,
    getBooks, getBook, addBook, updateBook, deleteBook, getCategories, addCategory,
    getUsers, getUserByEmail, addUser, updateUser, deleteUser, verifyLogin, setPasswordHashOnly,
    activeLoansCount, getAllRecords, getUserRecords, getUserActiveLoans, refreshOverdueStatuses,
    borrowBook, returnBook,
    getPendingReservations, getUserReservations, reserveBook, approveReservation, cancelReservation,
    toggleFavorite, getFavoriteBooks,
    getSettings, updateSettings
  };
})();

/* ---------------------------------------------------------------------- */
/* 3. AUTH LAYER                                                           */
/* ---------------------------------------------------------------------- */
/*
  PRODUCTION NOTE on SSO: the Google/Microsoft handlers below decode the
  identity token entirely in the browser so the demo works with zero backend
  and zero build step. That is fine for prototyping but NOT secure on its
  own, because a client-side script cannot be trusted to tell the truth
  about who signed in. Before going live, send the raw ID token to a small
  backend endpoint, verify its signature there (Google/Microsoft publish
  public keys for this), and only then create the session. Everything else
  in this file — the DB layer, the role-based UI, the dashboards — stays
  exactly the same; only the few lines marked below change.
*/
const Auth = (() => {
  function parseJwt(token) {
    const payload = token.split(".")[1];
    const json = decodeURIComponent(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))
      .split("").map(c => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join(""));
    return JSON.parse(json);
  }

  function setSession(user) {
    const session = { email: user.email, name: user.name, role: user.role };
    localStorage.setItem(CONFIG.sessionKey, JSON.stringify(session));
    return session;
  }
  function getSession() {
    const raw = localStorage.getItem(CONFIG.sessionKey);
    return raw ? JSON.parse(raw) : null;
  }
  function currentUser() {
    const s = getSession();
    if (!s) return null;
    // Keep the session's role in sync with the DB in case an admin changed it.
    const fresh = DB.getUserByEmail(s.email);
    if (!fresh) { logout(); return null; }
    if (fresh.role !== s.role || fresh.name !== s.name) setSession(fresh);
    return { email: fresh.email, name: fresh.name, role: fresh.role };
  }
  function logout() {
    localStorage.removeItem(CONFIG.sessionKey);
    window.location.href = "login.html";
  }

  async function loginWithPassword(email, password) {
    const user = await DB.verifyLogin(email, password);
    if (!user) throw new Error("Incorrect email or password.");
    return setSession(user);
  }

  // Called by the Google Identity Services button once a real client ID is
  // configured in CONFIG.googleClientId (see login.html for the script tag).
  async function handleGoogleCredential(idToken) {
    const payload = parseJwt(idToken); // demo-only decode — verify server-side in production
    return provisionFromSso(payload.email, payload.name);
  }

  // Placeholder for MSAL.js (Microsoft 365 / Azure AD). Wire this up the
  // same way as Google once an Azure app registration exists — see README.
  async function handleMicrosoftCredential(account) {
    return provisionFromSso(account.username, account.name);
  }

  async function provisionFromSso(email, name) {
    if (!email.toLowerCase().endsWith("@" + CONFIG.schoolDomain)) {
      throw new Error(`Please sign in with your official @${CONFIG.schoolDomain} Academy account.`);
    }
    let user = DB.getUserByEmail(email);
    if (!user) {
      // First time we see this Academy account: auto-provision as a student.
      // A librarian/admin can promote the role afterwards from the dashboard.
      const passwordHash = await DB.setPasswordHashOnly(email);
      user = await DB.addUser({ email, name: name || email, role: "student", password: passwordHash });
    }
    return setSession(user);
  }

  function requireRole(allowed) {
    const user = currentUser();
    if (!user) { window.location.href = `login.html?next=${encodeURIComponent(location.pathname)}`; return null; }
    if (allowed && !allowed.includes(user.role)) { window.location.href = "library.html"; return null; }
    return user;
  }

  return { currentUser, logout, loginWithPassword, handleGoogleCredential, handleMicrosoftCredential, requireRole, getSession };
})();

/* ---------------------------------------------------------------------- */
/* 4. UTILITIES                                                            */
/* ---------------------------------------------------------------------- */
function toast(message, type = "") {
  let region = document.getElementById("toast-region");
  if (!region) {
    region = document.createElement("div");
    region.id = "toast-region";
    document.body.appendChild(region);
  }
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  region.appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function formatDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function debounce(fn, wait = 250) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), wait); };
}

function initials(name) {
  return name.split(" ").filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join("");
}

const COVER_PALETTES = {
  Literature: ["#2F6F62", "#1f4d43"],
  Science: ["#7C8AB5", "#4d5a85"],
  Mathematics: ["#C6A15B", "#9c7c3e"],
  History: ["#B85C4A", "#8c3f31"],
  Technology: ["#14213D", "#2a3a63"]
};
function paletteFor(category) {
  if (COVER_PALETTES[category]) return COVER_PALETTES[category];
  // Deterministic fallback color for categories added later by an admin.
  let hash = 0;
  for (const c of category) hash = (hash * 31 + c.charCodeAt(0)) % 360;
  return [`hsl(${hash},38%,38%)`, `hsl(${hash},38%,22%)`];
}
function wrapTitle(title, maxChars = 16) {
  const words = title.split(" ");
  const lines = [];
  let line = "";
  words.forEach(w => {
    if ((line + " " + w).trim().length > maxChars) { lines.push(line.trim()); line = w; }
    else line = (line + " " + w).trim();
  });
  if (line) lines.push(line);
  return lines.slice(0, 4);
}
function bookCoverSVG(book) {
  const [c1, c2] = paletteFor(book.category);
  const lines = wrapTitle(book.title);
  const titleTspans = lines.map((l, i) => `<tspan x="24" dy="${i === 0 ? 0 : 20}">${escapeHtml(l)}</tspan>`).join("");
  return `
  <svg viewBox="0 0 240 320" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Cover of ${escapeHtml(book.title)}">
    <defs>
      <linearGradient id="g-${book.id}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
      </linearGradient>
    </defs>
    <rect width="240" height="320" fill="url(#g-${book.id})"/>
    <rect x="0" y="0" width="8" height="320" fill="rgba(0,0,0,0.18)"/>
    <rect x="20" y="34" width="34" height="3" fill="rgba(255,255,255,0.55)"/>
    <text x="24" y="70" fill="#fff" font-family="Fraunces, serif" font-size="19" font-weight="600">${titleTspans}</text>
    <text x="24" y="290" fill="rgba(255,255,255,0.8)" font-family="Inter, sans-serif" font-size="12">${escapeHtml(book.author)}</text>
    <text x="216" y="24" fill="rgba(255,255,255,0.65)" font-family="Inter, sans-serif" font-size="11" text-anchor="end">${book.year > 0 ? book.year : Math.abs(book.year) + " BCE"}</text>
  </svg>`;
}
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

function openModal(html) {
  closeModal();
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.id = "active-modal";
  overlay.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
      <button class="modal-close" aria-label="Close">&times;</button>${html}</div>`;
  overlay.addEventListener("click", e => { if (e.target === overlay) closeModal(); });
  overlay.querySelector(".modal-close").addEventListener("click", closeModal);
  document.addEventListener("keydown", escCloseOnce);
  document.body.appendChild(overlay);
  return overlay;
}
function escCloseOnce(e) { if (e.key === "Escape") closeModal(); }
function closeModal() {
  const m = document.getElementById("active-modal");
  if (m) m.remove();
  document.removeEventListener("keydown", escCloseOnce);
}

function renderNavUser() {
  const slot = document.querySelector("[data-nav-user]");
  if (!slot) return;
  const user = Auth.currentUser();
  if (!user) {
    slot.innerHTML = `<a href="login.html" class="btn btn-primary btn-sm">Sign in</a>`;
    return;
  }
  slot.innerHTML = `
    <a href="dashboard.html" class="btn btn-ghost btn-sm">Dashboard</a>
    <div class="avatar" title="${escapeHtml(user.name)}">${initials(user.name)}</div>
    <button class="btn btn-outline btn-sm" id="logout-btn">Sign out</button>`;
  document.getElementById("logout-btn").addEventListener("click", Auth.logout);
}

function setActiveNav() {
  const page = location.pathname.split("/").pop() || "index.html";
  document.querySelectorAll(".nav-links a").forEach(a => {
    if (a.getAttribute("href") === page) a.classList.add("active");
  });
}

function wireNavToggle() {
  const toggle = document.querySelector(".nav-toggle");
  const links = document.querySelector(".nav-links");
  if (toggle && links) toggle.addEventListener("click", () => links.classList.toggle("open"));
}

/* ---------------------------------------------------------------------- */
/* 5. PAGE CONTROLLERS                                                     */
/* ---------------------------------------------------------------------- */

async function boot() {
  await DB.init();
  DB.refreshOverdueStatuses();
  renderNavUser();
  setActiveNav();
  wireNavToggle();

  if (document.getElementById("featured-books")) initHome();
  if (document.getElementById("book-grid")) initLibrary();
  if (document.getElementById("login-form")) initLogin();
  if (document.getElementById("dash-shell")) initDashboard();

  // Cross-tab live sync: if data changes in another tab, refresh this view.
  window.addEventListener("storage", e => { if (e.key === CONFIG.storageKey) location.reload(); });
}

/* ---- Home page ---------------------------------------------------------- */
function initHome() {
  const grid = document.getElementById("featured-books");
  const featured = DB.getBooks({ sort: "rating" }).slice(0, 4);
  grid.innerHTML = featured.map(bookCardHtml).join("");
  grid.querySelectorAll(".book-card").forEach(card => card.addEventListener("click", () => showBookModal(card.dataset.id)));

  const form = document.getElementById("hero-search-form");
  if (form) form.addEventListener("submit", e => {
    e.preventDefault();
    const q = new FormData(form).get("q") || "";
    window.location.href = `library.html?q=${encodeURIComponent(q)}`;
  });

  document.getElementById("stat-total-books").textContent = DB.getBooks().length;
  document.getElementById("stat-categories").textContent = DB.getCategories().length;
}

/* ---- Shared book card markup --------------------------------------------- */
function bookCardHtml(book) {
  const available = book.availableCopies > 0;
  return `
  <article class="book-card" data-id="${book.id}" tabindex="0">
    <div class="book-cover">${bookCoverSVG(book)}</div>
    <div class="book-body">
      <span class="category-tag">${escapeHtml(book.category)}</span>
      <h3>${escapeHtml(book.title)}</h3>
      <p class="author">${escapeHtml(book.author)}</p>
      <div class="book-meta-row">
        <span class="pill ${available ? "pill-available" : "pill-unavailable"}">${available ? book.availableCopies + " available" : "All on loan"}</span>
        <span class="text-muted" style="font-size:.8rem">★ ${book.rating.toFixed(1)}</span>
      </div>
    </div>
  </article>`;
}

/* ---- Library / catalog page ---------------------------------------------- */
function initLibrary() {
  const grid = document.getElementById("book-grid");
  const searchInput = document.getElementById("search-input");
  const categorySelect = document.getElementById("category-select");
  const availSelect = document.getElementById("availability-select");
  const sortSelect = document.getElementById("sort-select");
  const countLabel = document.getElementById("result-count");

  const categories = DB.getCategories();
  categorySelect.innerHTML = `<option value="">All categories</option>` + categories.map(c => `<option value="${c}">${c}</option>`).join("");

  const params = new URLSearchParams(location.search);
  if (params.get("q")) searchInput.value = params.get("q");
  if (params.get("category")) categorySelect.value = params.get("category");

  function render() {
    const filters = { query: searchInput.value, category: categorySelect.value, availability: availSelect.value, sort: sortSelect.value };
    const books = DB.getBooks(filters);
    countLabel.textContent = `${books.length} book${books.length === 1 ? "" : "s"} found`;
    grid.innerHTML = books.length ? books.map(bookCardHtml).join("")
      : `<div class="empty-state" style="grid-column:1/-1"><strong>No books match your search</strong><p>Try a different keyword or clear your filters.</p></div>`;
    grid.querySelectorAll(".book-card").forEach(card => {
      card.addEventListener("click", () => showBookModal(card.dataset.id));
      card.addEventListener("keydown", e => { if (e.key === "Enter") showBookModal(card.dataset.id); });
    });
  }

  [searchInput].forEach(el => el.addEventListener("input", debounce(render, 200)));
  [categorySelect, availSelect, sortSelect].forEach(el => el.addEventListener("change", render));
  window.addEventListener("dlms:change", render);
  render();
}

/* ---- Book detail modal (borrow / reserve / favorite) ---------------------- */
function showBookModal(bookId) {
  const book = DB.getBook(bookId);
  if (!book) return;
  const user = Auth.currentUser();
  const isFavorite = user ? DB.getFavoriteBooks(user.email).some(b => b.id === book.id) : false;
  const available = book.availableCopies > 0;

  const overlay = openModal(`
    <div class="modal-body">
      <div class="book-cover">${bookCoverSVG(book)}</div>
      <div>
        <span class="category-tag">${escapeHtml(book.category)}</span>
        <h3 style="font-size:1.4rem;margin:8px 0 4px">${escapeHtml(book.title)}</h3>
        <p class="text-muted">by ${escapeHtml(book.author)} · ${book.year > 0 ? book.year : Math.abs(book.year) + " BCE"}</p>
        <p style="margin-top:14px">${escapeHtml(book.description)}</p>
        <div class="detail-list">
          <div>ISBN: <code>${escapeHtml(book.isbn)}</code></div>
          <div>Copies: ${book.availableCopies} of ${book.totalCopies} available</div>
          <div>Rating: ★ ${book.rating.toFixed(1)} / 5</div>
        </div>
        <div class="modal-actions">
          ${user
            ? `<button class="btn btn-primary" id="borrow-btn" ${available ? "" : "disabled"}>${available ? "Borrow this book" : "Currently unavailable"}</button>
               ${!available ? `<button class="btn btn-outline" id="reserve-btn">Reserve a copy</button>` : ""}
               <button class="btn btn-ghost" id="fav-btn">${isFavorite ? "♥ Saved" : "♡ Save to favorites"}</button>`
            : `<a href="login.html" class="btn btn-primary">Sign in to borrow</a>`}
        </div>
      </div>
    </div>`);

  if (user) {
    const borrowBtn = overlay.querySelector("#borrow-btn");
    if (borrowBtn) borrowBtn.addEventListener("click", () => {
      try {
        DB.borrowBook(book.id, user.email);
        const due = DB.getUserActiveLoans(user.email)[0].dueDate;
        toast(`"${book.title}" borrowed — due ${formatDate(due)}.`, "success");
        closeModal();
      } catch (err) { toast(err.message, "error"); }
    });
    const reserveBtn = overlay.querySelector("#reserve-btn");
    if (reserveBtn) reserveBtn.addEventListener("click", () => {
      try { DB.reserveBook(book.id, user.email); toast("Reservation placed. You'll be notified when a copy is free.", "success"); closeModal(); }
      catch (err) { toast(err.message, "error"); }
    });
    overlay.querySelector("#fav-btn").addEventListener("click", (e) => {
      const nowFav = DB.toggleFavorite(user.email, book.id);
      e.target.textContent = nowFav ? "♥ Saved" : "♡ Save to favorites";
    });
  }
}

/* ---- Login page ------------------------------------------------------------ */
function initLogin() {
  if (Auth.currentUser()) { window.location.href = "library.html"; return; }

  const form = document.getElementById("login-form");
  const msg = document.getElementById("login-msg");

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const data = new FormData(form);
    msg.classList.remove("show", "error", "success");
    try {
      await Auth.loginWithPassword(data.get("email"), data.get("password"));
      redirectAfterLogin();
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add("show", "error");
    }
  });

  // ---- Google Identity Services (functional once CONFIG.googleClientId is set)
  const googleBtn = document.getElementById("google-signin-btn");
  if (CONFIG.googleClientId && window.google?.accounts?.id) {
    google.accounts.id.initialize({
      client_id: CONFIG.googleClientId,
      callback: async (response) => {
        try { await Auth.handleGoogleCredential(response.credential); redirectAfterLogin(); }
        catch (err) { msg.textContent = err.message; msg.classList.add("show", "error"); }
      }
    });
    google.accounts.id.renderButton(googleBtn, { theme: "outline", size: "large", width: 320 });
  } else if (googleBtn) {
    googleBtn.innerHTML = `<button type="button" class="btn-sso" id="google-fallback">Sign in with Google Workspace</button>`;
    googleBtn.querySelector("#google-fallback").addEventListener("click", () => {
      toast("Add your Google Client ID in script.js (CONFIG.googleClientId) to enable this — see README.", "error");
    });
  }

  const msBtn = document.getElementById("microsoft-signin-btn");
  if (msBtn) msBtn.addEventListener("click", () => {
    if (!CONFIG.microsoftClientId) {
      toast("Add your Microsoft (Azure AD) Client ID in script.js to enable this — see README.", "error");
    } else {
      toast("Wire up MSAL.js here using CONFIG.microsoftClientId — see README for the snippet.", "error");
    }
  });

  function redirectAfterLogin() {
    const next = new URLSearchParams(location.search).get("next");
    window.location.href = next && next !== "/login.html" ? next.replace(/^\//, "") : "library.html";
  }
}

/* ---- Dashboard (role-aware) ------------------------------------------------ */
function initDashboard() {
  const user = Auth.requireRole(["student", "teacher", "librarian", "admin"]);
  if (!user) return;

  document.getElementById("dash-user-name").textContent = user.name;
  document.getElementById("dash-user-role").textContent = user.role;

  const sideNav = document.getElementById("dash-side-nav");
  const main = document.getElementById("dash-main");

  const sections = buildSections(user);
  sideNav.innerHTML = sections.map((s, i) => `<a href="#${s.id}" data-idx="${i}" class="${i === 0 ? "active" : ""}">${s.icon} ${s.label}</a>`).join("");

  function renderSection(idx) {
    main.innerHTML = sections[idx].render();
    sections[idx].after && sections[idx].after();
    sideNav.querySelectorAll("a").forEach((a, i) => a.classList.toggle("active", i === idx));
  }
  sideNav.querySelectorAll("a").forEach(a => a.addEventListener("click", e => {
    e.preventDefault();
    renderSection(Number(a.dataset.idx));
  }));
  window.addEventListener("dlms:change", () => {
    const activeIdx = [...sideNav.querySelectorAll("a")].findIndex(a => a.classList.contains("active"));
    renderSection(activeIdx > -1 ? activeIdx : 0);
  });
  renderSection(0);

  function buildSections(user) {
    const list = [];
    list.push({ id: "overview", icon: "📊", label: "Overview", render: () => overviewHtml(user) });

    if (user.role === "student" || user.role === "teacher") {
      list.push({ id: "loans", icon: "📚", label: "My Loans", render: () => myLoansHtml(user), after: () => wireMyLoans(user) });
      list.push({ id: "reservations", icon: "🔖", label: "My Reservations", render: () => myReservationsHtml(user), after: () => wireMyReservations(user) });
      list.push({ id: "favorites", icon: "♥", label: "Favorites", render: () => favoritesHtml(user), after: () => wireFavorites(user) });
      list.push({ id: "history", icon: "🕘", label: "History", render: () => historyHtml(user) });
    }

    if (user.role === "librarian" || user.role === "admin") {
      list.push({ id: "issue", icon: "➕", label: "Issue / Return", render: () => issueReturnHtml(), after: () => wireIssueReturn(user) });
      list.push({ id: "reservations-q", icon: "🔖", label: "Reservation Queue", render: () => reservationQueueHtml(), after: () => wireReservationQueue() });
      list.push({ id: "collection", icon: "📖", label: "Manage Collection", render: () => collectionHtml(), after: () => wireCollection() });
      list.push({ id: "records", icon: "📋", label: "All Borrow Records", render: () => allRecordsHtml() });
    }

    if (user.role === "admin") {
      list.push({ id: "users", icon: "👤", label: "Manage Users", render: () => usersHtml(), after: () => wireUsers() });
      list.push({ id: "settings", icon: "⚙️", label: "System Settings", render: () => settingsHtml(), after: () => wireSettings() });
    }
    return list;
  }

  // ---- Overview ----
  function overviewHtml(user) {
    const isStaff = user.role === "librarian" || user.role === "admin";
    const stats = isStaff ? [
      { label: "Total titles", value: DB.getBooks().length },
      { label: "Copies on loan", value: DB.getAllRecords().filter(r => r.status !== "returned").length },
      { label: "Pending reservations", value: DB.getPendingReservations().length },
      { label: "Registered users", value: DB.getUsers().length }
    ] : [
      { label: "Books borrowed", value: DB.getUserActiveLoans(user.email).length },
      { label: "Reservations", value: DB.getUserReservations(user.email).filter(r => r.status === "pending").length },
      { label: "Favorites saved", value: DB.getFavoriteBooks(user.email).length },
      { label: "Total borrowed (all time)", value: DB.getUserRecords(user.email).length }
    ];
    return `
      <div class="flex-between" style="margin-bottom:24px">
        <h2>Welcome back, ${escapeHtml(user.name.split(" ")[0])}</h2>
        <a href="library.html" class="btn btn-primary btn-sm">Browse library</a>
      </div>
      <div class="stat-grid">${stats.map(s => `<div class="stat-card"><strong>${s.value}</strong><span>${s.label}</span></div>`).join("")}</div>
      <div class="panel"><p class="text-muted">Signed in as <strong>${escapeHtml(user.email)}</strong> — role: <span class="badge-role">${user.role}</span>. Use the menu on the left to manage your library activity.</p></div>`;
  }

  // ---- Student/Teacher: My Loans ----
  function myLoansHtml(user) {
    const loans = DB.getUserActiveLoans(user.email);
    return `<div class="panel"><div class="panel-head"><h3>Currently borrowed</h3></div>
      ${loans.length ? tableHtml(["Title", "Issued", "Due", "Status", ""], loans.map(l => {
        const book = DB.getBook(l.bookId);
        return [book?.title || "—", formatDate(l.issueDate), formatDate(l.dueDate),
          `<span class="pill ${l.status === "overdue" ? "pill-unavailable" : "pill-available"}">${l.status}</span>`,
          `<button class="btn btn-outline btn-sm" data-view="${book?.id}">View</button>`];
      }))
      : emptyState("Nothing borrowed yet", "Head to the library to find your next book.")}
    </div>`;
  }
  function wireMyLoans() {
    document.querySelectorAll("[data-view]").forEach(b => b.addEventListener("click", () => showBookModal(b.dataset.view)));
  }

  // ---- Student/Teacher: Reservations ----
  function myReservationsHtml(user) {
    const list = DB.getUserReservations(user.email);
    return `<div class="panel"><div class="panel-head"><h3>My reservations</h3></div>
      ${list.length ? tableHtml(["Title", "Reserved", "Status", ""], list.map(r => {
        const book = DB.getBook(r.bookId);
        return [book?.title || "—", formatDate(r.reservedDate),
          `<span class="pill ${r.status === "pending" ? "pill-pending" : r.status === "fulfilled" ? "pill-available" : "pill-returned"}">${r.status}</span>`,
          r.status === "pending" ? `<button class="btn btn-danger btn-sm" data-cancel="${r.id}">Cancel</button>` : ""];
      }))
      : emptyState("No reservations", "Reserve a book that's currently on loan and we'll hold the next copy for you.")}
    </div>`;
  }
  function wireMyReservations(user) {
    document.querySelectorAll("[data-cancel]").forEach(b => b.addEventListener("click", () => {
      DB.cancelReservation(b.dataset.cancel); toast("Reservation cancelled.", "success");
    }));
  }

  // ---- Favorites ----
  function favoritesHtml(user) {
    const favs = DB.getFavoriteBooks(user.email);
    return `<div class="panel"><div class="panel-head"><h3>Favorites</h3></div>
      ${favs.length ? `<div class="book-grid">${favs.map(bookCardHtml).join("")}</div>` : emptyState("No favorites yet", "Tap the heart on any book to save it here.")}
    </div>`;
  }
  function wireFavorites(user) {
    document.querySelectorAll(".book-card").forEach(card => card.addEventListener("click", () => showBookModal(card.dataset.id)));
  }

  // ---- History ----
  function historyHtml(user) {
    const records = DB.getUserRecords(user.email);
    return `<div class="panel"><div class="panel-head"><h3>Borrowing history</h3></div>
      ${records.length ? tableHtml(["Title", "Issued", "Due", "Returned", "Status"], records.map(r => {
        const book = DB.getBook(r.bookId);
        return [book?.title || "—", formatDate(r.issueDate), formatDate(r.dueDate), formatDate(r.returnDate),
          `<span class="pill ${r.status === "returned" ? "pill-returned" : r.status === "overdue" ? "pill-unavailable" : "pill-available"}">${r.status}</span>`];
      }))
      : emptyState("No history yet", "Your past loans will appear here.")}
    </div>`;
  }

  // ---- Librarian/Admin: Issue & Return ----
  function issueReturnHtml() {
    const users = DB.getUsers().filter(u => u.role === "student" || u.role === "teacher");
    const books = DB.getBooks({ availability: "available" });
    const active = DB.getAllRecords().filter(r => r.status !== "returned");
    return `
      <div class="panel">
        <div class="panel-head"><h3>Issue a book</h3></div>
        <form id="issue-form" style="display:grid;grid-template-columns:1fr 1fr auto;gap:12px;align-items:end">
          <div class="field" style="margin:0"><label>Borrower</label>
            <select name="email" required>${users.map(u => `<option value="${u.email}">${u.name} (${u.role})</option>`).join("")}</select></div>
          <div class="field" style="margin:0"><label>Book</label>
            <select name="bookId" required>${books.map(b => `<option value="${b.id}">${escapeHtml(b.title)} — ${b.availableCopies} left</option>`).join("")}</select></div>
          <button class="btn btn-primary">Issue</button>
        </form>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>Books currently on loan</h3></div>
        ${active.length ? tableHtml(["Title", "Borrower", "Due", "Status", ""], active.map(r => {
          const book = DB.getBook(r.bookId); const u = DB.getUserByEmail(r.userEmail);
          return [book?.title || "—", u?.name || r.userEmail, formatDate(r.dueDate),
            `<span class="pill ${r.status === "overdue" ? "pill-unavailable" : "pill-available"}">${r.status}</span>`,
            `<button class="btn btn-gold btn-sm" data-return="${r.id}">Mark returned</button>`];
        })) : emptyState("Nothing on loan", "Issued books will show up here.")}
      </div>`;
  }
  function wireIssueReturn(user) {
    const form = document.getElementById("issue-form");
    if (form) form.addEventListener("submit", e => {
      e.preventDefault();
      const data = new FormData(form);
      try { DB.borrowBook(data.get("bookId"), data.get("email")); toast("Book issued.", "success"); }
      catch (err) { toast(err.message, "error"); }
    });
    document.querySelectorAll("[data-return]").forEach(b => b.addEventListener("click", () => {
      try { DB.returnBook(b.dataset.return); toast("Book marked as returned.", "success"); }
      catch (err) { toast(err.message, "error"); }
    }));
  }

  // ---- Librarian/Admin: Reservation queue ----
  function reservationQueueHtml() {
    const list = DB.getPendingReservations();
    return `<div class="panel"><div class="panel-head"><h3>Pending reservations</h3></div>
      ${list.length ? tableHtml(["Title", "Requested by", "Reserved on", "Copies free", ""], list.map(r => {
        const book = DB.getBook(r.bookId); const u = DB.getUserByEmail(r.userEmail);
        return [book?.title || "—", u?.name || r.userEmail, formatDate(r.reservedDate), book?.availableCopies ?? 0,
          `<button class="btn btn-primary btn-sm" data-approve="${r.id}" ${(book?.availableCopies ?? 0) < 1 ? "disabled" : ""}>Approve</button>
           <button class="btn btn-outline btn-sm" data-cancel="${r.id}">Cancel</button>`];
      })) : emptyState("Queue is empty", "Reservations placed by students and teachers will appear here.")}
    </div>`;
  }
  function wireReservationQueue() {
    document.querySelectorAll("[data-approve]").forEach(b => b.addEventListener("click", () => {
      try { DB.approveReservation(b.dataset.approve); toast("Reservation approved and issued.", "success"); }
      catch (err) { toast(err.message, "error"); }
    }));
    document.querySelectorAll("[data-cancel]").forEach(b => b.addEventListener("click", () => {
      DB.cancelReservation(b.dataset.cancel); toast("Reservation cancelled.", "success");
    }));
  }

  // ---- Librarian/Admin: Manage collection ----
  function collectionHtml() {
    const books = DB.getBooks();
    const categories = DB.getCategories();
    return `
      <div class="panel">
        <div class="panel-head"><h3>Add a new title</h3></div>
        <form id="add-book-form" style="display:grid;grid-template-columns:repeat(2,1fr);gap:14px">
          <div class="field"><label>Title</label><input name="title" required></div>
          <div class="field"><label>Author</label><input name="author" required></div>
          <div class="field"><label>Category</label><input name="category" list="cat-list" required>
            <datalist id="cat-list">${categories.map(c => `<option value="${c}">`).join("")}</datalist></div>
          <div class="field"><label>Year</label><input name="year" type="number" required></div>
          <div class="field"><label>ISBN</label><input name="isbn" required></div>
          <div class="field"><label>Total copies</label><input name="totalCopies" type="number" min="1" value="1" required></div>
          <div class="field" style="grid-column:1/-1"><label>Description</label><textarea name="description" rows="2" required></textarea></div>
          <div style="grid-column:1/-1"><button class="btn btn-primary">Add to collection</button></div>
        </form>
      </div>
      <div class="panel"><div class="panel-head"><h3>Full collection (${books.length})</h3></div>
        ${tableHtml(["Title", "Author", "Category", "Copies", ""], books.map(b => [
          escapeHtml(b.title), escapeHtml(b.author), escapeHtml(b.category), `${b.availableCopies}/${b.totalCopies}`,
          `<button class="btn btn-outline btn-sm" data-edit="${b.id}">Edit</button> <button class="btn btn-danger btn-sm" data-del="${b.id}">Delete</button>`
        ]))}
      </div>`;
  }
  function wireCollection() {
    const form = document.getElementById("add-book-form");
    form.addEventListener("submit", e => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(form).entries());
      d.year = Number(d.year); d.totalCopies = Number(d.totalCopies);
      DB.addBook(d);
      toast("Book added to the collection.", "success");
    });
    document.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", () => {
      if (confirm("Remove this title from the collection?")) { DB.deleteBook(b.dataset.del); toast("Book removed.", "success"); }
    }));
    document.querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", () => openEditBookModal(b.dataset.edit)));
  }
  function openEditBookModal(id) {
    const book = DB.getBook(id);
    const overlay = openModal(`
      <div style="padding:36px">
        <h3 style="margin-bottom:18px">Edit title</h3>
        <form id="edit-book-form" style="display:grid;grid-template-columns:repeat(2,1fr);gap:14px">
          <div class="field"><label>Title</label><input name="title" value="${escapeHtml(book.title)}" required></div>
          <div class="field"><label>Author</label><input name="author" value="${escapeHtml(book.author)}" required></div>
          <div class="field"><label>Category</label><input name="category" value="${escapeHtml(book.category)}" required></div>
          <div class="field"><label>Total copies</label><input name="totalCopies" type="number" min="0" value="${book.totalCopies}" required></div>
          <div class="field" style="grid-column:1/-1"><label>Description</label><textarea name="description" rows="2">${escapeHtml(book.description)}</textarea></div>
          <div style="grid-column:1/-1"><button class="btn btn-primary">Save changes</button></div>
        </form>
      </div>`);
    overlay.querySelector("#edit-book-form").addEventListener("submit", e => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(e.target).entries());
      const newTotal = Number(d.totalCopies);
      const diff = newTotal - book.totalCopies;
      d.totalCopies = newTotal;
      d.availableCopies = Math.max(0, book.availableCopies + diff);
      DB.updateBook(book.id, d);
      toast("Book updated.", "success");
      closeModal();
    });
  }

  // ---- Librarian/Admin: all records ----
  function allRecordsHtml() {
    const records = DB.getAllRecords();
    return `<div class="panel"><div class="panel-head"><h3>All borrowing records</h3></div>
      ${records.length ? tableHtml(["Title", "Borrower", "Issued", "Due", "Returned", "Status"], records.map(r => {
        const book = DB.getBook(r.bookId); const u = DB.getUserByEmail(r.userEmail);
        return [book?.title || "—", u?.name || r.userEmail, formatDate(r.issueDate), formatDate(r.dueDate), formatDate(r.returnDate),
          `<span class="pill ${r.status === "returned" ? "pill-returned" : r.status === "overdue" ? "pill-unavailable" : "pill-available"}">${r.status}</span>`];
      })) : emptyState("No records yet", "Borrowing activity will appear here.")}
    </div>`;
  }

  // ---- Admin: Manage users ----
  function usersHtml() {
    const users = DB.getUsers();
    return `
      <div class="panel">
        <div class="panel-head"><h3>Add a user</h3></div>
        <form id="add-user-form" style="display:grid;grid-template-columns:1fr 1fr 160px auto;gap:12px;align-items:end">
          <div class="field" style="margin:0"><label>Full name</label><input name="name" required></div>
          <div class="field" style="margin:0"><label>Academy email</label><input name="email" type="email" required placeholder="name@${CONFIG.schoolDomain}"></div>
          <div class="field" style="margin:0"><label>Role</label>
            <select name="role"><option value="student">Student</option><option value="teacher">Teacher</option><option value="librarian">Librarian</option><option value="admin">Administrator</option></select></div>
          <button class="btn btn-primary">Add user</button>
        </form>
        <p class="field-hint">New accounts get a temporary password of <code>${CONFIG.defaultPassword}</code> until the person signs in with SSO or resets it.</p>
      </div>
      <div class="panel"><div class="panel-head"><h3>All users (${users.length})</h3></div>
        ${tableHtml(["Name", "Email", "Role", ""], users.map(u => [
          escapeHtml(u.name), `<span class="mono">${escapeHtml(u.email)}</span>`,
          `<select data-role="${u.email}"><option value="student" ${u.role === "student" ? "selected" : ""}>Student</option><option value="teacher" ${u.role === "teacher" ? "selected" : ""}>Teacher</option><option value="librarian" ${u.role === "librarian" ? "selected" : ""}>Librarian</option><option value="admin" ${u.role === "admin" ? "selected" : ""}>Administrator</option></select>`,
          `<button class="btn btn-danger btn-sm" data-deluser="${u.email}">Remove</button>`
        ]))}
      </div>`;
  }
  function wireUsers() {
    document.getElementById("add-user-form").addEventListener("submit", async e => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(e.target).entries());
      try { await DB.addUser({ ...d, password: CONFIG.defaultPassword }); toast("User added.", "success"); }
      catch (err) { toast(err.message, "error"); }
    });
    document.querySelectorAll("[data-role]").forEach(sel => sel.addEventListener("change", () => {
      DB.updateUser(sel.dataset.role, { role: sel.value });
      toast("Role updated.", "success");
    }));
    document.querySelectorAll("[data-deluser]").forEach(b => b.addEventListener("click", () => {
      if (confirm("Remove this user?")) { DB.deleteUser(b.dataset.deluser); toast("User removed.", "success"); }
    }));
  }

  // ---- Admin: Settings ----
  function settingsHtml() {
    const s = DB.getSettings();
    return `<div class="panel"><div class="panel-head"><h3>System settings</h3></div>
      <form id="settings-form" style="display:grid;grid-template-columns:repeat(2,1fr);gap:14px;max-width:520px">
        <div class="field"><label>Loan period (days)</label><input name="loanDays" type="number" min="1" value="${s.loanDays}"></div>
        <div class="field"><label>Student loan limit</label><input name="student" type="number" min="1" value="${s.maxActiveLoans.student}"></div>
        <div class="field"><label>Teacher loan limit</label><input name="teacher" type="number" min="1" value="${s.maxActiveLoans.teacher}"></div>
        <div class="field"><label>Academy email domain</label><input name="schoolDomain" value="${s.schoolDomain}"></div>
        <div style="grid-column:1/-1"><button class="btn btn-primary">Save settings</button></div>
      </form>
    </div>`;
  }
  function wireSettings() {
    document.getElementById("settings-form").addEventListener("submit", e => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(e.target).entries());
      DB.updateSettings({
        loanDays: Number(d.loanDays), schoolDomain: d.schoolDomain,
        maxActiveLoans: { ...DB.getSettings().maxActiveLoans, student: Number(d.student), teacher: Number(d.teacher) }
      });
      toast("Settings saved.", "success");
    });
  }
}

/* ---- small render helpers -------------------------------------------------- */
function tableHtml(headers, rows) {
  return `<div class="table-wrap"><table><thead><tr>${headers.map(h => `<th>${h}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function emptyState(title, sub) {
  return `<div class="empty-state"><strong>${title}</strong><p>${sub}</p></div>`;
}

document.addEventListener("DOMContentLoaded", boot);
