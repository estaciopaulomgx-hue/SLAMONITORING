/* ============================================================
   DocTrack — Admin "User Status Report by Depot" (NEW module)
   ------------------------------------------------------------
   ADMIN ONLY. Adds to the existing 📊 Reports page:

     • A "User Status Report" section showing EVERY user's
       document status summary (Total / In Transit / Due Today /
       Overdue / Completed / SLA %).
     • A DEPOT filter — pick a depot and see only the users
       assigned to that depot (and their documents).
     • A USER filter and a per-document detail table.
     • ⬇ Export CSV of the filtered report.

   HOW IT GETS ALL USERS' DOCS:
   sync.js stores each user's documents in the cloud under
   "dt_docs::<userId>". This module (admin only) reads ALL those
   rows from the `app_state` table, so the admin sees everyone's
   documents — not just their own.

   NON-INVASIVE: does NOT modify script.js / sync.js / users.js /
   csv-converter.js / uppercase.js. It only wraps renderPage()
   and appends a section to the Reports page.
   ============================================================ */
(function () {
  "use strict";

  var LS = {
    get: function (k, d) { try { return JSON.parse(localStorage.getItem(k)) != null ? JSON.parse(localStorage.getItem(k)) : d; } catch (e) { return d; } }
  };
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function session() { return LS.get("dt_session", null); }
  function isAdmin() { var u = session(); return !!(u && u.role === "admin"); }
  function allUsers() { return LS.get("dt_users", []) || []; }

  // status of a doc — use the app's own computeStatus if available
  function statusOf(d) {
    if (typeof window.computeStatus === "function") return window.computeStatus(d);
    if (d.status === "completed") return "completed";
    var due = new Date(d.start); due.setDate(due.getDate() + (d.days || 0));
    var today = new Date(); today.setHours(0, 0, 0, 0); due.setHours(0, 0, 0, 0);
    var diff = Math.round((due - today) / 86400000);
    if (diff < 0) return "overdue";
    if (diff === 0) return "due_today";
    if (diff <= 1) return "due_soon";
    return "In Transit";
  }
  function dueOf(d) {
    try {
      if (typeof window.dueDate === "function") return window.dueDate(d);
      var x = new Date(d.start); x.setDate(x.getDate() + (d.days || 0));
      return x.toISOString().slice(0, 10);
    } catch (e) { return ""; }
  }
  function badge(s) {
    var map = {
      "In Transit": ["In Transit", "badge-info"],
      "due_soon":  ["Due Soon",  "badge-warning"],
      "due_today": ["Due Today", "badge-warning"],
      "overdue":   ["Overdue",   "badge-danger"],
      "completed": ["Completed", "badge-success"]
    };
    var m = map[s] || ["—", "badge-muted"];
    return '<span class="badge ' + m[1] + '">' + m[0] + "</span>";
  }

  var DEPOTS = [
    "1SAUYO", "1MEXAMINER", "1BULACAN", "2PAMPANGA", "3LAGUNA",
    "4ITTACLOBAN", "4ITILOILO", "4ITCEBU", "4ITBACOLOD",
    "5ITCAGAYANDERO", "5ITDAVO", "5ITZAMBOANGA"
  ];

  // ---------------- Cloud fetch: everyone's docs ----------------
  var sb = null;
  function client() {
    if (sb) return sb;
    if (!window.supabase || !window.SUPABASE_URL || !window.SUPABASE_ANON_KEY) return null;
    sb = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
    return sb;
  }

  // cache: [{ userId, doc }]
  var allDocsCache = null;
  var fetching = false;

  function fetchAllDocs() {
    var c = client();
    if (!c) {
      // Offline fallback — local docs only (tagged with created_by)
      var local = (LS.get("dt_docs", []) || []).map(function (d) {
        return { userId: d.created_by || null, doc: d };
      });
      return Promise.resolve(local);
    }
    return c.from("app_state").select("key,value").like("key", "dt_docs::%")
      .then(function (res) {
        if (res.error || !res.data) return [];
        var out = [];
        res.data.forEach(function (row) {
          var userId = String(row.key).slice("dt_docs::".length);
          var arr = row.value;
          if (typeof arr === "string") { try { arr = JSON.parse(arr); } catch (e) { arr = []; } }
          (arr || []).forEach(function (d) { out.push({ userId: userId, doc: d }); });
        });
        return out;
      })
      .catch(function () { return []; });
  }

  // ---------------- Filters (kept across re-renders) ----------------
  var fDepot = "all";
  var fUser  = "all";
  var fStatus = "all";

  // ---------------- Build / refresh the section ----------------
  function activePage() {
    if (window.__umActivePage) return window.__umActivePage;
    var a = document.querySelector(".nav-link.active[data-page]");
    return a ? a.dataset.page : null;
  }

  function maybeInject() {
    if (!isAdmin()) return;
    if (activePage() !== "reports") return;
    var pc = document.getElementById("pageContent");
    if (!pc) return;
    if (document.getElementById("adminDepotReport")) return; // already there

    var box = document.createElement("div");
    box.id = "adminDepotReport";
    box.innerHTML =
      '<div class="page-header" style="margin-top:24px">' +
        "<div><h2>👥 User Status Report</h2><p>Per-user document status — filter by depot</p></div>" +
        '<div style="display:flex;gap:8px">' +
          '<button class="btn-outline" id="adrRefresh">🔄 Refresh</button>' +
          '<button class="btn-outline" id="adrExport">⬇ Export CSV</button>' +
        "</div>" +
      "</div>" +
      '<div class="filters" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">' +
        '<select id="adrDepot" style="max-width:220px"></select>' +
        '<select id="adrUser"  style="max-width:240px"></select>' +
        '<select id="adrStatus" style="max-width:180px">' +
          '<option value="all">All Statuses</option>' +
          '<option value="In Transit">In Transit</option>' +
          '<option value="due_today">Due Today / Soon</option>' +
          '<option value="overdue">Overdue</option>' +
          '<option value="completed">Completed</option>' +
        "</select>" +
      "</div>" +
      '<div id="adrBody"><div class="empty">Loading user documents…</div></div>';
    pc.appendChild(box);

    box.querySelector("#adrRefresh").addEventListener("click", function () { load(true); });
    box.querySelector("#adrExport").addEventListener("click", exportCsv);
    box.querySelector("#adrDepot").addEventListener("change", function () { fDepot = this.value; fUser = "all"; renderBody(); });
    box.querySelector("#adrUser").addEventListener("change",  function () { fUser  = this.value; renderBody(); });
    box.querySelector("#adrStatus").addEventListener("change", function () { fStatus = this.value; renderBody(); });

    load(false);
  }

  function load(force) {
    if (fetching) return;
    if (allDocsCache && !force) { renderBody(); return; }
    fetching = true;
    fetchAllDocs().then(function (rows) {
      allDocsCache = rows;
      fetching = false;
      renderBody();
    });
  }

  function depotOptions() {
    var set = {};
    DEPOTS.forEach(function (d) { set[d] = true; });
    allUsers().forEach(function (u) { if (u.depot) set[u.depot] = true; });
    return Object.keys(set).sort();
  }

  function filteredData() {
    var users = allUsers();
    var byId = {};
    users.forEach(function (u) { byId[String(u.id)] = u; });

    // users in scope (by depot)
    var scopedUsers = users.filter(function (u) {
      if (fDepot !== "all" && (u.depot || "") !== fDepot) return false;
      if (fUser !== "all" && String(u.id) !== fUser) return false;
      return true;
    });
    var scopedIds = {};
    scopedUsers.forEach(function (u) { scopedIds[String(u.id)] = true; });

    // docs in scope
    var docs = (allDocsCache || []).filter(function (r) {
      if (!r.userId || !scopedIds[String(r.userId)]) return false;
      if (fStatus !== "all") {
        var s = statusOf(r.doc);
        if (fStatus === "due_today" && !(s === "due_today" || s === "due_soon")) return false;
        if ((fStatus === "In Transit" || fStatus === "overdue" || fStatus === "completed") && s !== fStatus) return false;
      }
      return true;
    });
    return { users: scopedUsers, docs: docs, byId: byId };
  }

  function summarize(userId, docs) {
    var t = { total: 0, transit: 0, due: 0, overdue: 0, completed: 0 };
    docs.forEach(function (r) {
      if (String(r.userId) !== String(userId)) return;
      t.total++;
      var s = statusOf(r.doc);
      if (s === "completed") t.completed++;
      else if (s === "overdue") t.overdue++;
      else if (s === "due_today" || s === "due_soon") t.due++;
      else t.transit++;
    });
    t.sla = t.total ? Math.round((t.completed / t.total) * 100) : 0;
    return t;
  }

  function renderBody() {
    var body = document.getElementById("adrBody");
    if (!body) return;

    // (re)fill selects, keeping selection
    var depSel = document.getElementById("adrDepot");
    var usrSel = document.getElementById("adrUser");
    if (depSel) {
      depSel.innerHTML = '<option value="all">All Depots</option>' + depotOptions().map(function (d) {
        return '<option value="' + esc(d) + '"' + (fDepot === d ? " selected" : "") + ">" + esc(d) + "</option>";
      }).join("");
      depSel.value = fDepot;
    }
    var data = filteredData();
    if (usrSel) {
      usrSel.innerHTML = '<option value="all">All Users' + (fDepot !== "all" ? " in " + esc(fDepot) : "") + "</option>" +
        data.users.map(function (u) {
          return '<option value="' + esc(String(u.id)) + '"' + (fUser === String(u.id) ? " selected" : "") + ">" +
            esc(u.full_name || u.email) + "</option>";
        }).join("");
      usrSel.value = fUser;
    }

    // Totals for the filtered set
    var tot = { total: 0, transit: 0, due: 0, overdue: 0, completed: 0 };
    data.docs.forEach(function (r) {
      tot.total++;
      var s = statusOf(r.doc);
      if (s === "completed") tot.completed++;
      else if (s === "overdue") tot.overdue++;
      else if (s === "due_today" || s === "due_soon") tot.due++;
      else tot.transit++;
    });

    // Per-user table
    var userRows = data.users.map(function (u) {
      var s = summarize(u.id, data.docs);
      return "<tr>" +
        "<td><b>" + esc(u.full_name || "—") + "</b><br><span style='color:var(--muted);font-size:12px'>" + esc(u.email || "") + "</span></td>" +
        "<td>" + esc(u.depot || "—") + "</td>" +
        "<td>" + esc(u.role || "user") + "</td>" +
        "<td>" + s.total + "</td>" +
        "<td>" + s.transit + "</td>" +
        "<td>" + s.due + "</td>" +
        "<td>" + (s.overdue ? "<b style='color:var(--danger)'>" + s.overdue + "</b>" : "0") + "</td>" +
        "<td>" + s.completed + "</td>" +
        "<td><b>" + s.sla + "%</b></td>" +
      "</tr>";
    }).join("");

    // Per-document table
    var docRows = data.docs.map(function (r) {
      var u = data.byId[String(r.userId)] || {};
      var d = r.doc;
      return "<tr>" +
        "<td>" + esc(u.full_name || u.email || r.userId) + "</td>" +
        "<td>" + esc(u.depot || "—") + "</td>" +
        "<td>" + esc(d.ref || "—") + "</td>" +
        "<td>" + esc(d.title || "—") + "</td>" +
        "<td>" + esc(d.type || "—") + "</td>" +
        "<td>" + esc(d.assignee || "—") + "</td>" +
        "<td>" + esc(dueOf(d)) + "</td>" +
        "<td>" + badge(statusOf(d)) + "</td>" +
      "</tr>";
    }).join("");

    body.innerHTML =
      '<div class="stats" style="margin-bottom:16px">' +
        stat("Users", data.users.length, "👥") +
        stat("Docs", tot.total, "📁") +
        stat("Overdue", tot.overdue, "🔴") +
        stat("Completed", tot.completed, "✅") +
      "</div>" +
      '<div class="card" style="margin-bottom:16px"><div class="card-header"><h3>Status per User' +
        (fDepot !== "all" ? " — " + esc(fDepot) : "") + "</h3></div>" +
        '<div class="card-body" style="overflow-x:auto"><table class="table"><thead><tr>' +
        "<th>User</th><th>Depot</th><th>Role</th><th>Total</th><th>In Transit</th><th>Due</th><th>Overdue</th><th>Completed</th><th>SLA</th>" +
        "</tr></thead><tbody>" + (userRows || '<tr><td colspan="9"><div class="empty">No users in this depot</div></td></tr>') + "</tbody></table></div></div>" +
      '<div class="card"><div class="card-header"><h3>Documents (' + data.docs.length + ")</h3></div>" +
        '<div class="card-body" style="overflow-x:auto"><table class="table"><thead><tr>' +
        "<th>User</th><th>Depot</th><th>Ref</th><th>Provided By</th><th>Type</th><th>Intended For</th><th>Due</th><th>Status</th>" +
        "</tr></thead><tbody>" + (docRows || '<tr><td colspan="8"><div class="empty">No documents match the filter</div></td></tr>') + "</tbody></table></div></div>";
  }

  function stat(label, value, icon) {
    if (typeof window.statCard === "function") { try { return window.statCard(label, value, icon); } catch (e) {} }
    return '<div class="card stat-card"><div class="card-body" style="display:flex;justify-content:space-between;align-items:center">' +
      "<div><div style='color:var(--muted);font-size:12px'>" + esc(label) + "</div><div style='font-size:22px;font-weight:700'>" + esc(String(value)) + "</div></div>" +
      "<div style='font-size:22px'>" + icon + "</div></div></div>";
  }

  function exportCsv() {
    var data = filteredData();
    var headers = ["User", "Email", "Depot", "Role", "Total", "In Transit", "Due", "Overdue", "Completed", "SLA %"];
    var rows = data.users.map(function (u) {
      var s = summarize(u.id, data.docs);
      return [u.full_name || "", u.email || "", u.depot || "", u.role || "user", s.total, s.transit, s.due, s.overdue, s.completed, s.sla];
    });
    var csv = [headers].concat(rows).map(function (r) {
      return r.map(function (v) { return '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"'; }).join(",");
    }).join("\n");
    var blob = new Blob([csv], { type: "text/csv" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "user-status-report" + (fDepot !== "all" ? "-" + fDepot : "") + ".csv";
    a.click();
    if (typeof window.toast === "function") window.toast("Report exported");
  }

  // ---------------- Hook renderPage (runs after users.js) ----------------
  var _prev = window.renderPage;
  window.renderPage = function () {
    var r = typeof _prev === "function" ? _prev.apply(this, arguments) : undefined;
    try { maybeInject(); } catch (e) { console.error("[admin-reports]", e); }
    return r;
  };

  // In case Reports is already open when this script loads
  document.addEventListener("DOMContentLoaded", function () {
    try { maybeInject(); } catch (e) {}
  });
})();
