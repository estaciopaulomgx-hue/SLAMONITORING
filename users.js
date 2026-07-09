/* ============================================================
   DocTrack — User Management module (Admin only)
   ------------------------------------------------------------
   Adds a self-contained "User Management" page + role-based
   access controls WITHOUT modifying script.js or sync.js.

   Features:
   - Seeds default admin: admin@dms.com / admin123
   - Extends user records with: depot, status, created_at
   - Admin-only "👥 User Management" nav link (URL-guarded too)
   - CRUD (create / edit / delete / reset password /
     enable-disable / assign role / assign depot)
   - Search + filter by role + filter by depot
   - Blocks login for inactive accounts
   - Auto-fills "Provided By" in New Document with user's depot
   - Scopes Dashboard / Documents / Reports / Activity views
     for the non-admin "User" role to only their own documents
   ============================================================ */
(function () {
  // -------- Smooth transitions (scoped styles) --------
  (function injectUMStyles(){
    if (document.getElementById("um-styles")) return;
    const st = document.createElement("style");
    st.id = "um-styles";
    st.textContent = `
      #umRows tr { transition: background-color .2s ease, transform .25s ease, opacity .25s ease; }
      #umRows tr:hover { background-color: rgba(0,0,0,.03); }
      #umRows tr.um-row-leave { opacity: 0; transform: translateX(24px); }
      #umRows tr.um-row-enter { animation: umFadeIn .28s ease both; }
      @keyframes umFadeIn { from { opacity:0; transform: translateY(-4px);} to { opacity:1; transform:none;} }
      .row-actions .btn-ghost { transition: transform .15s ease, background-color .15s ease, color .15s ease; }
      .row-actions .btn-ghost:hover { transform: scale(1.12); }
      .badge { transition: transform .2s ease; }
      .filters input, .filters select { transition: border-color .2s ease, box-shadow .2s ease; }
      .filters input:focus, .filters select:focus { box-shadow: 0 0 0 3px rgba(59,130,246,.18); }
      .modal { animation: umOverlay .2s ease both; }
      .modal .modal-card { animation: umPop .25s cubic-bezier(.2,.9,.3,1.2) both; }
      .modal.um-closing { animation: umOverlayOut .2s ease both; }
      .modal.um-closing .modal-card { animation: umPopOut .2s ease both; }
      @keyframes umOverlay { from{opacity:0} to{opacity:1} }
      @keyframes umOverlayOut { from{opacity:1} to{opacity:0} }
      @keyframes umPop { from{opacity:0; transform: translateY(8px) scale(.96);} to{opacity:1; transform:none;} }
      @keyframes umPopOut { to { opacity:0; transform: translateY(6px) scale(.97);} }
      .btn-primary, .btn-ghost { transition: transform .12s ease, background-color .15s ease, box-shadow .15s ease; }
      .btn-primary:active, .btn-ghost:active { transform: scale(.96); }
    `;
    document.head.appendChild(st);
  })();

  const DEPOTS = [
    "1SAUYO","1MEXAMINER","1BULACAN","2PAMPANGA","3LAGUNA",
    "4ITTACLOBAN","4ITILOILO","4ITCEBU","4ITBACOLOD",
    "5ITCAGAYANDERO","5ITDAVO","5ITZAMBOANGA"
  ];

  const LS = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
  };
  const $  = (s, r=document) => r.querySelector(s);
  const $$ = (s, r=document) => r.querySelectorAll(s);
  const toast = (m) => (typeof window.toast === "function" ? window.toast(m) : alert(m));

  // -------- Normalize existing users + seed default admin --------
  function normalizeAndSeed() {
    const users = LS.get("dt_users", []) || [];
    let changed = false;

    users.forEach(u => {
      if (!u.status)     { u.status = "active"; changed = true; }
      if (!u.depot)      { u.depot  = "";       changed = true; }
      if (!u.created_at) { u.created_at = new Date().toISOString(); changed = true; }
      if (!u.role)       { u.role   = "user";   changed = true; }
    });

    const hasDefault = users.some(u => (u.email||"").toLowerCase() === "admin@dms.com");
    if (!hasDefault) {
      users.push({
        id: "u_admin_default",
        email: "admin@dms.com",
        password: "admin123",
        full_name: "System Administrator",
        department: "IT",
        role: "admin",
        depot: "",
        status: "active",
        created_at: new Date().toISOString()
      });
      changed = true;
    }
    if (changed) LS.set("dt_users", users);
  }
  normalizeAndSeed();

  // Re-seed after cloud sync brings the users list in
  if (window.DTSync && typeof window.DTSync.whenReady === "function") {
    window.DTSync.whenReady().then(() => {
      try { if (typeof window.DTSync.reloadUsers === "function") return window.DTSync.reloadUsers(); }
      catch {}
    }).then(() => normalizeAndSeed()).catch(() => {});
  }

  // -------- Helpers --------
  function currentUser() { return LS.get("dt_session", null); }
  function isAdmin() { const u = currentUser(); return !!(u && u.role === "admin"); }
  function pushUsers(users) {
    LS.set("dt_users", users);
    // sync.js listens on localStorage.setItem and mirrors to cloud
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c => (
      {"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));
  }

  // -------- Access-control: sidebar visibility --------
  function applyAccessControl() {
    const admin = isAdmin();
    document.body.classList.toggle("role-admin", admin);
    document.body.classList.toggle("role-user", !admin);
    $$(".admin-only").forEach(el => el.classList.toggle("hidden", !admin));
  }

  // -------- Block inactive users at login --------
  document.addEventListener("submit", function (e) {
    const f = e.target;
    if (!f || f.id !== "loginForm") return;
    // Let sync-guard + original handler run first, then verify status.
    setTimeout(() => {
      const sess = currentUser();
      if (sess && sess.status === "inactive") {
        localStorage.removeItem("dt_session");
        $("#app") && $("#app").classList.add("hidden");
        $("#loginPage") && $("#loginPage").classList.remove("hidden");
        toast("This account has been disabled. Contact your administrator.");
      } else if (sess) {
        applyAccessControl();
      }
    }, 50);
  }, false);

  // -------- Nav tracking + admin guard (capture phase, runs BEFORE script.js) --------
  window.__umActivePage = null;
  document.addEventListener("click", function (e) {
    const a = e.target && e.target.closest && e.target.closest(".nav-link[data-page]");
    if (!a) return;
    const page = a.dataset.page;
    if (page === "users" && !isAdmin()) {
      e.preventDefault(); e.stopImmediatePropagation(); toast("Access denied"); return;
    }
    // Record which page the user picked so our renderPage() override knows.
    window.__umActivePage = page;
  }, true);

  // -------- Auto-fill "Provided By" with the signed-in user's depot --------
  const _origOpenDocModal = window.openDocModal;
  if (typeof _origOpenDocModal === "function") {
    window.openDocModal = function (id) {
      _origOpenDocModal(id);
      if (!id) {
        const u = currentUser();
        const dep = u && u.depot;
        const sel = document.getElementById("dTitle");
        if (sel && dep) {
          const opt = Array.from(sel.options).find(o => o.value === dep || o.text === dep);
          if (opt) sel.value = opt.value || opt.text;
        }
      }
    };
  }

  // -------- Tag new docs with created_by (so "User" sees only own) --------
  const _docForm = document.getElementById("docForm");
  if (_docForm) {
    _docForm.addEventListener("submit", function () {
      // Runs after the original handler which unshifts the new doc.
      setTimeout(() => {
        const u = currentUser(); if (!u) return;
        const docs = LS.get("dt_docs", []);
        let mutated = false;
        docs.forEach(d => { if (!d.created_by) { d.created_by = u.id; mutated = true; } });
        if (mutated) LS.set("dt_docs", docs);
      }, 0);
    }, false);
  }

  // -------- Scope docs view for the "User" role --------
  // We temporarily wrap localStorage.getItem around each render call so
  // dt_docs is filtered ONLY while the page renders. Sync + writes are
  // untouched.
  function withScopedDocs(fn) {
    const u = currentUser();
    if (!u || u.role === "admin") return fn();
    const origGet = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      const raw = origGet.call(this, key);
      if (key !== "dt_docs" || raw == null) return raw;
      try {
        const arr = JSON.parse(raw) || [];
        const own = arr.filter(d => !d.created_by || d.created_by === u.id);
        return JSON.stringify(own);
      } catch { return raw; }
    };
    try { return fn(); } finally { Storage.prototype.getItem = origGet; }
  }

  // -------- Monkey-patch renderPage to inject Users page + scoping --------
  const _prevRenderPage = window.renderPage;
  window.renderPage = function () {
    applyAccessControl();
    const page = window.__umActivePage;

    // Users page (admin-only)
    if (page === "users") {
      if (!isAdmin()) {
        window.__umActivePage = "dashboard";
        $$(".nav-link").forEach(x => x.classList.remove("active"));
        const dash = document.querySelector('.nav-link[data-page="dashboard"]');
        if (dash) dash.classList.add("active");
        if (typeof _prevRenderPage === "function") return _prevRenderPage();
        return renderUsersDenied();
      }
      // If we are already on the Users page and only data changed,
      // refresh just the rows to avoid wiping search/filter inputs.
      if (document.getElementById("umRows")) return refreshUsersRows();
      return renderUsersPage();
    }

    // Any other page: run the original renderer (docs are scoped for non-admins).
    if (typeof _prevRenderPage === "function") {
      return withScopedDocs(_prevRenderPage);
    }
  };

  // script.js already binds click handlers for every .nav-link that
  // toggles .active and calls renderPage(). Our capture-phase listener
  // above sets __umActivePage before script.js runs, so no extra wiring
  // is needed here — this keeps navigation to/from the Users page smooth
  // and consistent with every other page.
  document.addEventListener("DOMContentLoaded", () => {
    // Default the active page from the currently-active nav link so the
    // first render after login knows where we are.
    const active = document.querySelector(".nav-link.active");
    if (active && active.dataset && active.dataset.page && !window.__umActivePage) {
      window.__umActivePage = active.dataset.page;
    }
  });

  function renderUsersDenied() {
    const el = document.getElementById("pageContent");
    if (el) el.innerHTML = `<div class="card"><div class="card-body">
      <h2>Access denied</h2><p>You do not have permission to view this page.</p>
    </div></div>`;
  }

  // ==================== USER MANAGEMENT PAGE ====================
  let uSearch = "", uRoleFilter = "all", uDepotFilter = "all";

  function renderUsersPage() {
    const el = document.getElementById("pageContent");
    if (!el) return;
    el.innerHTML = `
      <div class="page-header">
        <div>
          <h2>👥 User Management</h2>
          <p>Create, edit, and manage system accounts</p>
        </div>
        <button class="btn-primary" id="umNew">+ New User</button>
      </div>

      <div class="filters">
        <input id="umSearch" placeholder="🔍 Search name, email, department..." value="${esc(uSearch)}" />
        <select id="umRole">
          <option value="all">All Roles</option>
          <option value="admin" ${uRoleFilter==="admin"?"selected":""}>Admin</option>
          <option value="user" ${uRoleFilter==="user"?"selected":""}>User</option>
        </select>
        <select id="umDepot">
          <option value="all">All Depots</option>
          ${DEPOTS.map(d => `<option value="${d}" ${uDepotFilter===d?"selected":""}>${d}</option>`).join("")}
        </select>
      </div>

      <div class="card"><div class="table-wrap"><table>
        <thead><tr>
          <th>Name</th><th>Email</th><th>Role</th><th>Depot</th>
          <th>Status</th><th>Created</th><th>Actions</th>
        </tr></thead>
        <tbody id="umRows"></tbody>
      </table></div></div>
    `;

    document.getElementById("umNew").onclick = () => openUserModal(null);
    document.getElementById("umSearch").oninput = (e) => { uSearch = e.target.value; refreshUsersRows(); };
    document.getElementById("umRole").onchange  = (e) => { uRoleFilter = e.target.value; refreshUsersRows(); };
    document.getElementById("umDepot").onchange = (e) => { uDepotFilter = e.target.value; refreshUsersRows(); };

    refreshUsersRows();
  }

  function refreshUsersRows() {
    const body = document.getElementById("umRows");
    if (!body) return;
    const q = uSearch.trim().toLowerCase();
    const users = (LS.get("dt_users", []) || []).slice().sort((a,b) => {
      return String(b.created_at||"").localeCompare(String(a.created_at||""));
    });
    const rows = users.filter(u => {
      if (uRoleFilter !== "all" && u.role !== uRoleFilter) return false;
      if (uDepotFilter !== "all" && (u.depot||"") !== uDepotFilter) return false;
      if (q) {
        const hay = `${u.full_name||""} ${u.email||""} ${u.department||""} ${u.depot||""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="7" class="empty">No users found</td></tr>`;
      return;
    }

    body.innerHTML = rows.map(u => {
      const status = u.status || "active";
      const statusBadge = status === "active"
        ? `<span class="badge badge-success">Active</span>`
        : `<span class="badge badge-danger">Inactive</span>`;
      const roleBadge = u.role === "admin"
        ? `<span class="badge badge-info">Admin</span>`
        : `<span class="badge badge-muted">User</span>`;
      const created = u.created_at ? new Date(u.created_at).toLocaleDateString() : "—";
      return `
        <tr>
          <td><b>${esc(u.full_name)}</b><div style="font-size:11px;color:var(--muted)">${esc(u.department||"")}</div></td>
          <td>${esc(u.email)}</td>
          <td>${roleBadge}</td>
          <td>${esc(u.depot||"—")}</td>
          <td>${statusBadge}</td>
          <td>${created}</td>
          <td class="row-actions">
            <button class="btn-ghost" title="Edit" data-act="edit" data-id="${esc(u.id)}">✏️</button>
            <button class="btn-ghost" title="Reset password" data-act="pw" data-id="${esc(u.id)}">🔑</button>
            <button class="btn-ghost" title="${status==='active'?'Disable':'Enable'}" data-act="toggle" data-id="${esc(u.id)}">${status==='active'?'🚫':'✅'}</button>
            <button class="btn-ghost" title="Delete" data-act="del" data-id="${esc(u.id)}">🗑️</button>
          </td>
        </tr>`;
    }).join("");

    body.querySelectorAll("tr").forEach((tr,i) => {
      tr.classList.add("um-row-enter");
      tr.style.animationDelay = Math.min(i,8)*15 + "ms";
    });
    body.querySelectorAll("button[data-act]").forEach(btn => {
      btn.onclick = () => handleUserAction(btn.dataset.act, btn.dataset.id);
    });
  }

  function handleUserAction(act, id) {
    const users = LS.get("dt_users", []) || [];
    const u = users.find(x => x.id === id);
    if (!u) return toast("User not found");

    if (act === "edit") return openUserModal(u);
    if (act === "pw")   return openPasswordModal(u);

    if (act === "toggle") {
      // Prevent locking out the last active admin
      if (u.role === "admin" && u.status !== "inactive") {
        const activeAdmins = users.filter(x => x.role === "admin" && (x.status||"active") === "active").length;
        if (activeAdmins <= 1) return toast("Cannot disable the last active admin");
      }
      u.status = (u.status === "active") ? "inactive" : "active";
      pushUsers(users);
      toast(`Account ${u.status}`);
      // If disabling the currently-logged-in user, log them out
      const s = currentUser();
      if (s && s.id === u.id && u.status === "inactive") {
        localStorage.removeItem("dt_session");
        location.reload();
      }
      return refreshUsersRows();
    }

    if (act === "del") {
      const sess = currentUser();
      if (sess && sess.id === u.id) return toast("You cannot delete your own account");
      if (u.role === "admin") {
        const remainingAdmins = users.filter(x => x.role === "admin" && x.id !== u.id).length;
        if (remainingAdmins === 0) return toast("Cannot delete the last admin");
      }
      if (!confirm(`Delete user "${u.full_name}"? This cannot be undone.`)) return;
      // Tombstone the email so cloud sync merge cannot resurrect it
      const tombs = LS.get("dt_users_deleted", []) || [];
      const em = String(u.email||"").toLowerCase();
      if (em && !tombs.includes(em)) { tombs.push(em); LS.set("dt_users_deleted", tombs); }
      const next = users.filter(x => x.id !== u.id);
      pushUsers(next);
      // Animate the row out, then refresh
      const row = document.querySelector(`button[data-act="del"][data-id="${CSS.escape(u.id)}"]`)?.closest("tr");
      if (row) { row.classList.add("um-row-leave"); setTimeout(refreshUsersRows, 260); }
      else { refreshUsersRows(); }
      toast("User deleted");
      return;
    }
  }

  // -------- User form modal (create/edit) --------
  function openUserModal(user) {
    const isEdit = !!user;
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.innerHTML = `
      <div class="modal-card">
        <div class="modal-header">
          <h3>${isEdit ? "Edit User" : "New User"}</h3>
          <button class="icon-btn" data-close>✕</button>
        </div>
        <form class="modal-body" id="umForm">
          <div class="grid-2">
            <div><label>Full Name *</label>
              <input type="text" id="uName" required value="${esc(user?.full_name||"")}" /></div>
            <div><label>Email *</label>
              <input type="email" id="uEmail" required value="${esc(user?.email||"")}" /></div>
            <div><label>Department</label>
              <input type="text" id="uDept" value="${esc(user?.department||"")}" /></div>
            <div><label>Role *</label>
              <select id="uRole" required>
                <option value="user"  ${user?.role==="user"?"selected":""}>User</option>
                <option value="admin" ${user?.role==="admin"?"selected":""}>Admin</option>
              </select></div>
            <div><label>Assigned Depot</label>
              <select id="uDepot">
                <option value="">— None —</option>
                ${DEPOTS.map(d => `<option value="${d}" ${user?.depot===d?"selected":""}>${d}</option>`).join("")}
              </select></div>
            <div><label>Account Status *</label>
              <select id="uStatus" required>
                <option value="active"   ${(user?.status||"active")==="active"?"selected":""}>Active</option>
                <option value="inactive" ${user?.status==="inactive"?"selected":""}>Inactive</option>
              </select></div>
            ${isEdit ? "" : `
            <div><label>Password *</label>
              <input type="password" id="uPass" required minlength="6" /></div>
            <div><label>Confirm Password *</label>
              <input type="password" id="uPass2" required minlength="6" /></div>
            `}
          </div>
          <div class="modal-actions">
            <button type="button" class="btn-ghost" data-close>Cancel</button>
            <button type="submit" class="btn-primary">${isEdit ? "Save Changes" : "Create User"}</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(modal);
    const closeModal = () => { modal.classList.add("um-closing"); setTimeout(()=>modal.remove(), 190); };
    modal.querySelectorAll("[data-close]").forEach(b => b.onclick = closeModal);
    modal.onclick = (e) => { if (e.target === modal) closeModal(); };

    modal.querySelector("#umForm").onsubmit = (e) => {
      e.preventDefault();
      const users = LS.get("dt_users", []) || [];
      const name  = modal.querySelector("#uName").value.trim();
      const email = modal.querySelector("#uEmail").value.trim().toLowerCase();
      const dept  = modal.querySelector("#uDept").value.trim();
      const role  = modal.querySelector("#uRole").value;
      const depot = modal.querySelector("#uDepot").value;
      const status= modal.querySelector("#uStatus").value;

      if (!name || !email) return toast("Name and email are required");

      // Unique email
      const dup = users.some(x => (x.email||"").toLowerCase() === email && (!user || x.id !== user.id));
      if (dup) return toast("Email address already in use");

      if (isEdit) {
        // Protect: don't demote last admin
        if (user.role === "admin" && role !== "admin") {
          const remaining = users.filter(x => x.role === "admin" && x.id !== user.id).length;
          if (remaining === 0) return toast("Cannot demote the last admin");
        }
        const idx = users.findIndex(x => x.id === user.id);
        users[idx] = { ...users[idx], full_name: name, email, department: dept, role, depot, status };
        pushUsers(users);
        // Sync currently-logged-in user copy
        const s = currentUser();
        if (s && s.id === user.id) LS.set("dt_session", users[idx]);
        toast("User updated");
      } else {
        const pw  = modal.querySelector("#uPass").value;
        const pw2 = modal.querySelector("#uPass2").value;
        if (pw.length < 6) return toast("Password must be at least 6 characters");
        if (pw !== pw2)    return toast("Passwords do not match");
        users.push({
          id: "u" + Date.now(),
          full_name: name, email, department: dept, role,
          depot, status, password: pw,
          created_at: new Date().toISOString()
        });
        pushUsers(users);
        toast("User created");
      }
      closeModal();
      refreshUsersRows();
    };
  }

  // -------- Reset password modal --------
  function openPasswordModal(user) {
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.innerHTML = `
      <div class="modal-card">
        <div class="modal-header">
          <h3>Reset Password — ${esc(user.full_name)}</h3>
          <button class="icon-btn" data-close>✕</button>
        </div>
        <form class="modal-body" id="pwForm">
          <label>New Password *</label>
          <input type="password" id="pwNew" required minlength="6" />
          <label>Confirm New Password *</label>
          <input type="password" id="pwNew2" required minlength="6" />
          <div class="modal-actions">
            <button type="button" class="btn-ghost" data-close>Cancel</button>
            <button type="submit" class="btn-primary">Reset Password</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(modal);
    const closeModal = () => { modal.classList.add("um-closing"); setTimeout(()=>modal.remove(), 190); };
    modal.querySelectorAll("[data-close]").forEach(b => b.onclick = closeModal);
    modal.onclick = (e) => { if (e.target === modal) closeModal(); };

    modal.querySelector("#pwForm").onsubmit = (e) => {
      e.preventDefault();
      const p1 = modal.querySelector("#pwNew").value;
      const p2 = modal.querySelector("#pwNew2").value;
      if (p1.length < 6) return toast("Password must be at least 6 characters");
      if (p1 !== p2) return toast("Passwords do not match");
      const users = LS.get("dt_users", []) || [];
      const idx = users.findIndex(x => x.id === user.id);
      if (idx < 0) return toast("User not found");
      users[idx].password = p1;
      pushUsers(users);
      const s = currentUser();
      if (s && s.id === user.id) LS.set("dt_session", users[idx]);
      toast("Password reset");
      closeModal();
    };
  }

  // -------- Initial pass (in case user already signed in) --------
  applyAccessControl();
})();
