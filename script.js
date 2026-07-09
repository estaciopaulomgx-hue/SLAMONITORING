/* ============================================================
   DocTrack — Document Monitoring & SLA System (Static Demo)
   Pure HTML/CSS/JS. Data persists in localStorage.
   ============================================================ */

// ---------- EmailJS configuration ----------
const EMAILJS_SERVICE_ID  = "service_vyvtsfm";
const EMAILJS_TEMPLATE_ID = "template_1a295ko";
const EMAILJS_TO_EMAIL    = "pauloestacio57@gmail.com";
const EMAILJS_SUPPORT     = "support@company.com";

// ---------- Location → Google Drive folder map ----------
// Files for each "Intended For" location are stored in Supabase under
// a folder named after the location (e.g. "2PAMPANGA/<file>"). The
// links below open the corresponding Drive folder in a new tab so you
// can drag-drop the same files there manually.
const LOCATION_DRIVE_MAP = {
  "1SAUYO":         "",
  "1MEXAMINER":     "",
  "1BULACAN":       "",
  "2PAMPANGA":      "https://drive.google.com/drive/folders/1fMp2YMrwoJSAPxg2Rf8_stEsqaVrVQYy",
  "3LAGUNA":        "",
  "4ITTACLOBAN":    "",
  "4ITILOILO":      "",
  "4ITCEBU":        "",
  "4ITBACOLOD":     "",
  "5ITCAGAYANDERO": "",
  "5ITDAVO":        "",
  "5ITZAMBOANGA":   ""
};
function driveLinkFor(loc){
  if(!loc) return "";
  let key = String(loc).trim().toUpperCase().replace(/\s+/g,"");
  // Condition: accept new WHS codes and map back to original keys
  if (window.WHS_CODE_ALIAS_REVERSE && window.WHS_CODE_ALIAS_REVERSE[key]) {
    key = window.WHS_CODE_ALIAS_REVERSE[key];
  }
  return LOCATION_DRIVE_MAP[key] || "";
}


function sanitizeFolder(s){ return String(s||"misc").trim().replace(/[^\w.\-]+/g,"_") || "misc"; }

// Canonicalize a location code to the ORIGINAL LOCATION_DRIVE_MAP key so
// uploads land in the same folder regardless of whether the UI shows the
// new WHS code (e.g. "3ITLAG") or the original key (e.g. "3LAGUNA").
function canonicalLoc(loc){
  if(!loc) return "";
  let key = String(loc).trim().toUpperCase().replace(/\s+/g,"");
  if (window.WHS_CODE_ALIAS_REVERSE && window.WHS_CODE_ALIAS_REVERSE[key]) {
    key = window.WHS_CODE_ALIAS_REVERSE[key];
  }
  return key;
}


// ---------- Local folder linking (File System Access API) ----------
// Per-location folder handle stored in IndexedDB so it survives reloads.
// User must click "Link folder" once per location (Chrome/Edge only).
const __IDB_NAME="doctrack_fs", __IDB_STORE="handles";
function _idb(){
  return new Promise((res,rej)=>{
    const r=indexedDB.open(__IDB_NAME,1);
    r.onupgradeneeded=()=>r.result.createObjectStore(__IDB_STORE);
    r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error);
  });
}
async function fsSaveHandle(loc, handle){
  const db=await _idb();
  return new Promise((res,rej)=>{
    const tx=db.transaction(__IDB_STORE,"readwrite");
    tx.objectStore(__IDB_STORE).put(handle, loc);
    tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error);
  });
}
async function fsLoadHandle(loc){
  const db=await _idb();
  return new Promise((res,rej)=>{
    const tx=db.transaction(__IDB_STORE,"readonly");
    const r=tx.objectStore(__IDB_STORE).get(loc);
    r.onsuccess=()=>res(r.result||null); r.onerror=()=>rej(r.error);
  });
}
async function fsDeleteHandle(loc){
  const db=await _idb();
  return new Promise((res,rej)=>{
    const tx=db.transaction(__IDB_STORE,"readwrite");
    tx.objectStore(__IDB_STORE).delete(loc);
    tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error);
  });
}
async function fsEnsurePermission(handle, mode="readwrite"){
  if(!handle || !handle.queryPermission) return false;
  if((await handle.queryPermission({mode}))==="granted") return true;
  return (await handle.requestPermission({mode}))==="granted";
}
async function fsLinkLocation(loc){
  if(!window.showDirectoryPicker){
    toast("Browser does not support local folder linking (use Chrome/Edge).");
    return null;
  }
  const handle = await window.showDirectoryPicker({ id:"doctrack_"+loc, mode:"readwrite" });
  await fsSaveHandle(loc, handle);
  toast("Linked local folder for " + loc);
  return handle;
}
async function fsWriteFile(loc, file, displayName){
  // Try every reasonable key variant so uploads always land in the linked
  // Desktop folder regardless of whether it was linked using the original
  // key (e.g. "3LAGUNA") or the new WHS display code (e.g. "3ITLAG").
  const raw = String(loc||"").trim();
  const upper = raw.toUpperCase().replace(/\s+/g,"");
  const canon = (typeof canonicalLoc === "function" ? canonicalLoc(raw) : upper) || upper;
  const alias = (window.WHS_CODE_MAP && window.WHS_CODE_MAP[canon]) || "";
  const tried = [];
  const candidates = [canon, alias, upper, raw].filter((v,i,a)=> v && a.indexOf(v)===i);
  let handle = null, usedKey = "";
  for(const key of candidates){
    tried.push(key);
    const h = await fsLoadHandle(key).catch(()=>null);
    if(h){ handle = h; usedKey = key; break; }
  }
  if(!handle) return { skipped:true, reason:"no local folder linked for "+canon+" (tried: "+tried.join(", ")+")" };
  const ok = await fsEnsurePermission(handle,"readwrite");
  if(!ok) return { skipped:true, reason:"permission denied for "+usedKey };
  const name = (displayName || file.name).replace(/[\\/:*?"<>|]/g,"_");
  const fh = await handle.getFileHandle(name, { create:true });
  const w = await fh.createWritable();
  await w.write(file);
  await w.close();
  return { ok:true, name, key: usedKey };
}

// ---------- Google Drive direct upload (per location) ----------
// Fill in GOOGLE_CLIENT_ID with an OAuth 2.0 Web Client ID from
// https://console.cloud.google.com/apis/credentials  (Authorized JS origin
// must match the site that serves this page). Enable the Google Drive API
// in the same Cloud project. Files will be uploaded to the actual Drive
// folder mapped per location below — not just the Supabase bucket.
const GOOGLE_CLIENT_ID = ""; // <-- PASTE YOUR OAUTH CLIENT ID HERE
const GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

function driveFolderIdFor(loc){
  const url = driveLinkFor(loc);
  if(!url) return "";
  const m = url.match(/folders\/([A-Za-z0-9_-]+)/);
  return m ? m[1] : "";
}

let __driveTokenClient = null;
let __driveAccessToken = null;
let __driveTokenExp = 0;

function _getDriveToken(){
  return new Promise((resolve, reject) => {
    if(!GOOGLE_CLIENT_ID){ reject(new Error("GOOGLE_CLIENT_ID not set in script.js")); return; }
    if(!window.google || !google.accounts || !google.accounts.oauth2){
      reject(new Error("Google Identity Services not loaded")); return;
    }
    if(__driveAccessToken && Date.now() < __driveTokenExp - 60000){
      resolve(__driveAccessToken); return;
    }
    if(!__driveTokenClient){
      __driveTokenClient = google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: GOOGLE_DRIVE_SCOPE,
        callback: () => {} // set per-request below
      });
    }
    __driveTokenClient.callback = (resp) => {
      if(resp && resp.access_token){
        __driveAccessToken = resp.access_token;
        __driveTokenExp = Date.now() + (resp.expires_in ? resp.expires_in*1000 : 3600000);
        resolve(__driveAccessToken);
      } else {
        reject(new Error(resp && resp.error ? resp.error : "Google auth failed"));
      }
    };
    __driveTokenClient.requestAccessToken({ prompt: "" });
  });
}

// Upload a File to a Google Drive folder. Returns { id, webViewLink } or null.
async function driveUpload(file, folderId, displayName){
  if(!folderId) return { skipped: true, reason: "no folder mapped for location" };
  if(!GOOGLE_CLIENT_ID) return { skipped: true, reason: "GOOGLE_CLIENT_ID not set" };
  const token = await _getDriveToken();
  const metadata = {
    name: displayName || file.name,
    parents: [folderId],
    mimeType: file.type || "application/octet-stream"
  };
  const boundary = "-------doctrack" + Math.random().toString(36).slice(2);
  const delim = `\r\n--${boundary}\r\n`;
  const close = `\r\n--${boundary}--`;
  const fileBuf = await file.arrayBuffer();
  const head =
    delim + "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
    JSON.stringify(metadata) +
    delim + `Content-Type: ${metadata.mimeType}\r\n\r\n`;
  const headBytes = new TextEncoder().encode(head);
  const closeBytes = new TextEncoder().encode(close);
  const body = new Uint8Array(headBytes.length + fileBuf.byteLength + closeBytes.length);
  body.set(headBytes, 0);
  body.set(new Uint8Array(fileBuf), headBytes.length);
  body.set(closeBytes, headBytes.length + fileBuf.byteLength);

  const res = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": `multipart/related; boundary=${boundary}`
      },
      body
    }
  );
  if(!res.ok){
    const txt = await res.text().catch(()=> "");
    throw new Error("Drive upload failed: " + res.status + " " + txt.slice(0,200));
  }
  return await res.json();
}



/**
 * Send a notification email through EmailJS.
 * Always called with an object so the template variables map 1:1
 * to the EmailJS template ({{recipient_name}}, {{document_name}},
 * {{document_type}}, {{due_date}}, {{status}}, {{document_link}},
 * {{support_email}}).
 *
 * Returns the EmailJS promise so callers can chain if they want.
 */
function sendEmailNotification(data) {
  // Defensive: never let a stray non-object call break the page.
  if (!data || typeof data !== "object") {
    console.warn("sendEmailNotification: ignoring non-object payload", data);
    return Promise.resolve();
  }
  if (typeof emailjs === "undefined" || !emailjs.send) {
    console.warn("sendEmailNotification: EmailJS SDK not loaded yet");
    return Promise.resolve();
  }

  const params = {
    to_email:        data.to_email        || EMAILJS_TO_EMAIL,
    recipient_name:  String(data.recipient_name  || ""),
    document_name:   String(data.document_name   || ""),
    document_type:   String(data.document_type   || ""),
    due_date:        String(data.due_date        || ""),
    status:          String(data.status          || ""),
    document_link:   String(data.document_link   || "#"),
    support_email:   String(data.support_email   || EMAILJS_SUPPORT)
  };

  return emailjs.send(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, params)
    .then(res => { console.log("[EmailJS] sent", params.status, res.status); return res; })
    .catch(err => { console.error("[EmailJS] failed", err); throw err; });
}

// ---------- Storage helpers ----------
const LS = {
  get(k, d){ try{ return JSON.parse(localStorage.getItem(k)) ?? d; }catch{ return d; } },
  set(k, v){ localStorage.setItem(k, JSON.stringify(v)); }
};

// ---------- Periodic overdue scanner ----------
// Runs every minute. For each doc that just became overdue, send one
// email notification and mark it so we never resend it.
// Periodic scanner — fires email notifications ONLY for:
//   • DUE TODAY   (once per doc, when it first becomes due today)
//   • OVERDUE     (once per doc, when it first becomes overdue)
// Completed sends are fired immediately from completeDoc().
function scanDocsForEmails(){
  const docs = LS.get('dt_docs', []);
  let changed = false;
  docs.forEach(doc => {
    const status = computeStatus(doc);
    if (status === "overdue" && !doc.emailSent) {
      sendEmailNotification({
        recipient_name: doc.assignee || "",
        document_name:  doc.title || "",
        document_type:  doc.type  || "",
        due_date:       dueDate(doc),
        status:         "OVERDUE",
        document_link:  "#"
      });
      doc.emailSent = true;
      changed = true;
    }
    if (status === "due_today" && !doc.dueTodayEmailSent) {
      sendEmailNotification({
        recipient_name: doc.assignee || "",
        document_name:  doc.title || "",
        document_type:  doc.type  || "",
        due_date:       dueDate(doc),
        status:         "DUE TODAY",
        document_link:  "#"
      });
      doc.dueTodayEmailSent = true;
      changed = true;
    }
  });
  if (changed) LS.set('dt_docs', docs);
}
scanDocsForEmails();
setInterval(scanDocsForEmails, 60000);

// ---------- Seed data ----------
function seed(){
  if(LS.get('dt_seeded')) return;
  const users = [
    { id:'u1', email:'dataWhs@gmail.com', password:'Mgxpass02', full_name:'Alice Admin', department:'Operations', role:'admin' },
    
  ];
  const today = new Date();
  const d = (offset)=>{ const x=new Date(today); x.setDate(x.getDate()+offset); return x.toISOString().slice(0,10); };
  const docs = [];
  const logs = [];
  const notifs = [];
  void d; // keep helper referenced
  LS.set('dt_users', users);
  LS.set('dt_docs', docs);
  LS.set('dt_logs', logs);
  LS.set('dt_notifs', notifs);
  LS.set('dt_seeded', true);
}
seed();

// ---------- State ----------
let currentUser = LS.get('dt_session', null);
let currentPage = 'dashboard';
let statusFilter = 'all';
let editingId = null;

// ---------- Utils ----------
const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);

function toast(msg){
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  setTimeout(()=>t.classList.add('hidden'), 2500);
}

function computeStatus(doc){
  if(doc.status === 'completed') return 'completed';
  const due = new Date(doc.start); due.setDate(due.getDate()+doc.days);
  const today = new Date(); today.setHours(0,0,0,0); due.setHours(0,0,0,0);
  const diff = Math.round((due - today)/86400000);
  if(diff < 0) return 'overdue';
  if(diff === 0) return 'due_today';
  if(diff <= 1) return 'due_soon';
  return 'In Transit';
}

function dueDate(doc){
  const d = new Date(doc.start); d.setDate(d.getDate()+doc.days);
  return d.toISOString().slice(0,10);
}

function statusBadge(s){
  const map = {
    'In Transit':['In Transit','badge-info'], 'due_soon':['Due Soon','badge-warning'],
    'due_today':['Due Today','badge-warning'], 'overdue':['Overdue','badge-danger'],
    'completed':['Completed','badge-success']
  };
  const [t,cls] = map[s] || ['—','badge-muted'];
  return `<span class="badge ${cls}">${t}</span>`;
}

function log(docId, action, detail){
  const logs = LS.get('dt_logs', []);
  logs.unshift({ id:'l'+Date.now(), doc_id:docId, action, user:currentUser.full_name, at:new Date().toISOString(), detail });
  LS.set('dt_logs', logs);
}

function addNotif(title, message){
  const ns = LS.get('dt_notifs', []);
  ns.unshift({ id:'n'+Date.now(), user_id:currentUser.id, title, message, read:false, at:new Date().toISOString() });
  LS.set('dt_notifs', ns);
}

// ---------- Auth ----------
function showLogin(){ $('#loginPage').classList.remove('hidden'); $('#app').classList.add('hidden'); }
function showApp(){
  $('#loginPage').classList.add('hidden'); $('#app').classList.remove('hidden');
  $('#userName').textContent = currentUser.full_name;
  $('#userRole').textContent = currentUser.role;
  $('#userAvatar').textContent = currentUser.full_name.charAt(0).toUpperCase();
  renderPage();
  renderNotifBell();
}

$$('.tab').forEach(b=>b.onclick = ()=>{
  $$('.tab').forEach(x=>x.classList.remove('active'));
  $$('.auth-form').forEach(x=>x.classList.remove('active'));
  b.classList.add('active');
  $('#'+b.dataset.tab+'Form').classList.add('active');
});

$('#loginForm').onsubmit = e=>{
  e.preventDefault();
  const email = $('#loginEmail').value.trim().toLowerCase();
  const pw = $('#loginPassword').value;
  const u = LS.get('dt_users',[]).find(u=>u.email===email && u.password===pw);
  if(!u) return toast('Invalid credentials');
  currentUser = u; LS.set('dt_session', u);
  toast('Welcome, '+u.full_name); showApp();
};

$('#signupForm').onsubmit = e=>{
  e.preventDefault();
  const email = $('#signupEmail').value.trim().toLowerCase();
  const users = LS.get('dt_users',[]);
  if(users.some(u=>u.email===email)) return toast('Email already exists');
  const u = {
    id:'u'+Date.now(), email, password:$('#signupPassword').value,
    full_name:$('#signupName').value, department:$('#signupDept').value,
    role: users.length===0 ? 'admin' : 'user'
  };
  users.push(u); LS.set('dt_users', users);
  currentUser = u; LS.set('dt_session', u);
  toast('Account created'); showApp();
};

$('#logoutBtn').onclick = ()=>{
  currentUser = null; localStorage.removeItem('dt_session'); showLogin();
};

// ---------- Theme ----------
$('#themeToggle').onclick = ()=>{
  document.documentElement.classList.toggle('dark');
  const dark = document.documentElement.classList.contains('dark');
  $('#themeToggle').textContent = dark ? '☀️' : '🌙';
  LS.set('dt_theme', dark ? 'dark':'light');
};
if(LS.get('dt_theme')==='dark'){ document.documentElement.classList.add('dark'); }

// ---------- Notifications ----------
$('#notifBtn').onclick = ()=>{ $('#notifPanel').classList.toggle('hidden'); renderNotifPanel(); };

function renderNotifBell(){
  const ns = LS.get('dt_notifs',[]).filter(n=>n.user_id===currentUser.id && !n.read);
  $('#notifDot').classList.toggle('hidden', ns.length===0);
}
function renderNotifPanel(){
  const list = LS.get('dt_notifs',[]).filter(n=>n.user_id===currentUser.id);
  const el = $('#notifList');
  if(!list.length){ el.innerHTML = '<div class="empty">No notifications</div>'; return; }
  el.innerHTML = list.map(n=>`
    <div class="notif-item" data-id="${n.id}" style="${n.read?'opacity:.55':''}">
      <div class="t">${n.title}</div><div class="m">${n.message}</div>
    </div>`).join('');
  el.querySelectorAll('.notif-item').forEach(it=>it.onclick=()=>{
    const ns = LS.get('dt_notifs',[]);
    const f = ns.find(x=>x.id===it.dataset.id); if(f){ f.read=true; LS.set('dt_notifs',ns); }
    renderNotifBell(); renderNotifPanel();
  });
}

// ---------- Navigation ----------
$$('.nav-link').forEach(a=>a.onclick=()=>{
  $$('.nav-link').forEach(x=>x.classList.remove('active'));
  a.classList.add('active');
  currentPage = a.dataset.page;
  renderPage();
});

function renderPage(){
  const map = { dashboard:renderDashboard, documents:renderDocuments, reports:renderReports, activity:renderActivity };
  (map[currentPage] || renderDashboard)();
}

// ---------- Dashboard ----------
function renderDashboard(){
  const docs = LS.get('dt_docs',[]);
  const counts = { 'In Transit': 0, 'due_today': 0, 'overdue': 0, 'completed': 0 };
  docs.forEach(d=>{ const s=computeStatus(d); counts[s==='due_soon'?'due_today':s] = (counts[s==='due_soon'?'due_today':s]||0)+1; });

  const nearDue = docs.filter(d=>['due_today','due_soon'].includes(computeStatus(d))).slice(0,5);
  const topOverdue = docs.filter(d=>computeStatus(d)==='overdue')
    .sort((a,b)=> new Date(dueDate(a))-new Date(dueDate(b))).slice(0,5);
  const recent = LS.get('dt_logs',[]).slice(0,6);

  $('#pageContent').innerHTML = `
    <div class="page-header">
      <div><h2>Dashboard</h2><p>Overview of document SLAs and recent activity</p></div>
    </div>
    <div class="stats">
      ${statCard('Total Documents', docs.length, '📁')}
      ${statCard('In Transit', counts['In Transit'], '🟢')}
      ${statCard('Due Today / Soon', counts.due_today, '⚠️')}
      ${statCard('Overdue', counts.overdue, '🔴')}
      ${statCard('Completed', counts.completed, '✅')}
    </div>
    <div class="grid-cols-2">
      <div class="card">
        <div class="card-header"><h3>Status Distribution</h3></div>
        <div class="card-body">${donutChart(counts, docs.length)}</div>
      </div>
      <div class="card">
        <div class="card-header"><h3>Documents by Type</h3></div>
        <div class="card-body">${typeChart(docs)}</div>
      </div>
    </div>
    <div class="grid-cols-2">
      <div class="card">
        <div class="card-header"><h3>Nearing Due (24h)</h3></div>
        <div class="card-body">${listDocs(nearDue, 'No documents due soon')}</div>
      </div>
      <div class="card">
        <div class="card-header"><h3>Top Overdue</h3></div>
        <div class="card-body">${listDocs(topOverdue, 'No overdue documents')}</div>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><h3>Recent Activity</h3></div>
      <div class="card-body">
        ${recent.length ? recent.map(l=>`
          <div class="activity-item">
            <div class="activity-icon">🕒</div>
            <div class="activity-body">
              <div class="activity-title">${l.detail}</div>
              <div class="activity-meta">${l.user} · ${new Date(l.at).toLocaleString()}</div>
            </div>
          </div>`).join('') : '<div class="empty">No activity yet</div>'}
      </div>
    </div>
  `;
}

function statCard(label,value,icon){
  return `<div class="stat-card"><span class="stat-icon">${icon}</span>
    <div class="stat-label">${label}</div><div class="stat-value">${value}</div></div>`;
}

function listDocs(arr, emptyMsg){
  if(!arr.length) return `<div class="empty">${emptyMsg}</div>`;
  return arr.map(d=>`
    <div class="activity-item">
      <div class="activity-icon">📄</div>
      <div class="activity-body">
        <div class="activity-title">${d.title}</div>
        <div class="activity-meta">${d.ref||'—'} · Due ${dueDate(d)} · ${statusBadge(computeStatus(d))}</div>
      </div>
    </div>`).join('');
}

function donutChart(counts, total){
  const data = [
    {label:'In Transit', value:counts['In Transit']||0, color:'#3b82f6'},
    {label:'Due Soon/Today', value:counts.due_today||0, color:'#f59e0b'},
    {label:'Overdue', value:counts.overdue||0, color:'#ef4444'},
    {label:'Completed', value:counts.completed||0, color:'#10b981'}
  ];
  const r=60, c=2*Math.PI*r; let offset=0;
  const slices = data.map(d=>{
    const len = total ? (d.value/total)*c : 0;
    const s = `<circle r="${r}" cx="80" cy="80" fill="transparent" stroke="${d.color}" stroke-width="22"
      stroke-dasharray="${len} ${c-len}" stroke-dashoffset="${-offset}" transform="rotate(-90 80 80)" />`;
    offset += len; return s;
  }).join('');
  return `<div class="donut">
    <svg viewBox="0 0 160 160"><circle r="60" cx="80" cy="80" fill="transparent" stroke="#e2e8f0" stroke-width="22"/>${slices}
      <text x="80" y="85" text-anchor="middle" font-size="22" font-weight="700" fill="currentColor">${total}</text></svg>
    <div class="legend">${data.map(d=>`<div class="legend-item"><span class="legend-dot" style="background:${d.color}"></span>${d.label} <b>(${d.value})</b></div>`).join('')}</div>
  </div>`;
}

function typeChart(docs){
  const types = {};
  docs.forEach(d=>{ types[d.type]=(types[d.type]||0)+1; });
  const max = Math.max(...Object.values(types),1);
  const colorFor = (k)=>{
    const key = String(k||"").trim().toUpperCase();
    if (key === "CATALOG REQUEST") return "#ef4444"; // red
    if (key === "STF")             return "#f59e0b"; // orange
    return "";
  };
  return `<div class="chart">
    ${Object.entries(types).map(([k,v])=>{
      const c = colorFor(k);
      const style = `height:${(v/max)*160}px${c?`;background:${c}`:""}`;
      return `
      <div class="bar-group">
        <div class="bar-value">${v}</div>
        <div class="bar" style="${style}"></div>
        <div class="bar-label">${k}</div>
      </div>`;
    }).join('')}
  </div>`;
}

// ---------- Documents ----------
function renderDocuments(){
  $('#pageContent').innerHTML = `
    <div class="page-header">
      <div><h2>Documents</h2><p>Track and manage all documents</p></div>
      <div style="display:flex;gap:8px">
        <button class="btn-outline" onclick="exportCSV()">⬇ Export CSV</button>
        <button class="btn-primary" onclick="openDocModal()">+ New Document</button>
      </div>
    </div>
    <div class="status-tabs" id="statusTabs">
      ${['all','In Transit','due_today','overdue','completed'].map(s=>`
        <button data-s="${s}" class="${statusFilter===s?'active':''}">${s.replace('_',' ').replace(/\b\w/g,c=>c.toUpperCase())}</button>`).join('')}
    </div>
    <div class="filters">
      <input id="fSearch" placeholder="🔍 Search provided by, ref, intended for..." />
      <select id="fType"><option value="">All Types</option>
        ${['STB','STF','CATALOG REQUEST','IT','Report'].map(t=>`<option>${t}</option>`).join('')}</select>
      <input id="fAssignee" placeholder="Filter intended for" />
      <input id="fFrom" type="date" />
      <input id="fTo" type="date" />
    </div>
    <div class="table-wrap"><table>
      <thead><tr>
        <th>Provided By</th><th>Ref</th><th>Type</th><th>Intended For</th>
        <th>Start</th><th>Days</th><th>Due</th><th>Priority</th><th>Status</th><th>Actions</th>
      </tr></thead>
      <tbody id="docRows"></tbody>
    </table></div>
  `;
  ['fSearch','fType','fAssignee','fFrom','fTo'].forEach(id=>$('#'+id).oninput=refreshRows);
  $('#statusTabs').querySelectorAll('button').forEach(b=>b.onclick=()=>{
    statusFilter = b.dataset.s; renderDocuments();
  });
  refreshRows();
}

function refreshRows(){
  let docs = LS.get('dt_docs',[]);
  const q = $('#fSearch')?.value.toLowerCase()||'';
  const t = $('#fType')?.value||'';
  const a = $('#fAssignee')?.value.toLowerCase()||'';
  const from = $('#fFrom')?.value, to = $('#fTo')?.value;
  docs = docs.filter(d=>{
    const s = computeStatus(d);
    if(statusFilter!=='all'){
      if(statusFilter==='due_today' && !['due_today','due_soon'].includes(s)) return false;
      if(['In Transit','overdue','completed'].includes(statusFilter) && s!==statusFilter) return false;
    }
    if(q && !(`${d.title} ${d.ref} ${d.assignee}`.toLowerCase().includes(q))) return false;
    if(t && d.type!==t) return false;
    if(a && !d.assignee.toLowerCase().includes(a)) return false;
    if(from && d.start < from) return false;
    if(to && d.start > to) return false;
    return true;
  });
  const rows = docs.map(d=>`
    <tr>
      <td><b>${d.title}</b><div style="font-size:11px;color:var(--muted)">${d.desc||''}</div></td>
      <td>${d.ref||'—'}</td><td>${d.type}</td><td>${d.assignee}</td>
      <td>${d.start}</td><td>${d.days}d</td><td>${dueDate(d)}</td>
      <td><span class="badge badge-muted">${d.priority}</span></td>
      <td>${statusBadge(computeStatus(d))}</td>
      <td class="row-actions">
        <button class="btn-ghost" title="Edit" onclick="openDocModal('${d.id}')">✏️</button>
        ${d.status!=='completed'?`<button class="btn-ghost" title="Complete" onclick="completeDoc('${d.id}')">✅</button>`:''}
        <button class="btn-ghost" title="Upload file" onclick="uploadDocFile('${d.id}')">📤</button>
        <button class="btn-ghost" title="View Docs" onclick="viewDocFiles('${d.id}')">📂 View Docs</button>
        <button class="btn-ghost" title="Delete" onclick="deleteDoc('${d.id}')">🗑️</button>
      </td>
    </tr>`).join('');
  $('#docRows').innerHTML = rows || `<tr><td colspan="10" class="empty">No documents found</td></tr>`;
}

window.openDocModal = (id)=>{
  editingId = id || null;
  $('#modalTitle').textContent = id ? 'Edit Document' : 'New Document';
  const d = id ? LS.get('dt_docs',[]).find(x=>x.id===id) : null;
  $('#dTitle').value = d?.title||''; $('#dRef').value = d?.ref||'';
  $('#dType').value = d?.type||'Memo'; $('#dAssignee').value = d?.assignee||'';
  $('#dStart').value = d?.start || new Date().toISOString().slice(0,10);
  $('#dDays').value = d?.days||2; $('#dStatus').value = d?.status||'active';
  $('#dPriority').value = d?.priority||'Medium'; $('#dDesc').value = d?.desc||'';
  $('#docModal').classList.remove('hidden');
};
$('#modalClose').onclick = $('#modalCancel').onclick = ()=>$('#docModal').classList.add('hidden');

$('#docForm').onsubmit = e=>{
  e.preventDefault();
  const docs = LS.get('dt_docs',[]);
  const _refVal = $('#dRef').value.trim();
  if(!_refVal){ toast('Reference No. is required'); return; }
  const _dupRef = docs.some(x => x.ref && x.ref.trim().toLowerCase() === _refVal.toLowerCase() && x.id !== editingId);
  if(_dupRef){ toast('A document with this reference number already exists'); return; }
  const payload = {
    title:$('#dTitle').value, ref:$('#dRef').value, type:$('#dType').value,
    assignee:$('#dAssignee').value, start:$('#dStart').value, days:parseInt($('#dDays').value),
    status:$('#dStatus').value, priority:$('#dPriority').value, desc:$('#dDesc').value
  };
  if(editingId){
    const i = docs.findIndex(x=>x.id===editingId);
    docs[i] = {...docs[i], ...payload};
    log(editingId,'updated',`Updated "${payload.title}"`);
    toast('Document updated');
  } else {
    const id = 'd'+Date.now();
    docs.unshift({ id, ...payload });
    log(id,'created',`Created "${payload.title}"`);
    addNotif('New document', `${payload.title} created`);
    toast('Document created');
  }
  LS.set('dt_docs', docs);
  $('#docModal').classList.add('hidden');
  refreshRows(); renderNotifBell();
};

window.completeDoc = (id)=>{
  const docs = LS.get('dt_docs',[]);
  const d = docs.find(x=>x.id===id); if(!d) return;
  d.status='completed'; LS.set('dt_docs',docs);
  log(id,'completed',`Completed "${d.title}"`);
  toast('Marked completed'); refreshRows();

sendEmailNotification({
    recipient_name: currentUser.full_name,
    document_name: d.title,
    document_type: d.type,
    due_date: dueDate(d),
    status: "COMPLETED",
    document_link: "#",
    support_email: "support@company.com"
});
};
window.deleteDoc = (id)=>{
  if(!confirm('Delete this document?')) return;
  const docs = LS.get('dt_docs',[]).filter(x=>x.id!==id);
  LS.set('dt_docs',docs); log(id,'deleted','Deleted document');
  toast('Deleted'); refreshRows();
};

window.exportCSV = ()=>{
  const docs = LS.get('dt_docs',[]);
  const headers = ['Provided By','Ref','Type','Intended For','Start','Days','Due','Priority','Status'];
  const rows = docs.map(d=>[d.title,d.ref,d.type,d.assignee,d.start,d.days,dueDate(d),d.priority,computeStatus(d)]);
  const csv = [headers, ...rows].map(r=>r.map(v=>`"${(v??'').toString().replace(/"/g,'""')}"`).join(',')).join('\n');
  const blob = new Blob([csv],{type:'text/csv'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'documents.csv'; a.click();
  toast('Exported CSV');
};

// ---------- Reports ----------
function renderReports(){
  const docs = LS.get('dt_docs',[]);
  const byType = {}, byAssignee = {}, byStatus = { 'In Transit': 0, 'due_today': 0, 'overdue': 0, 'completed': 0 };
  docs.forEach(d=>{
    byType[d.type]=(byType[d.type]||0)+1;
    byAssignee[d.assignee]=(byAssignee[d.assignee]||0)+1;
    const s=computeStatus(d); byStatus[s==='due_soon'?'due_today':s]++;
  });
  const total = docs.length, completed = byStatus.completed;
  const onTime = docs.filter(d=>d.status==='completed').length;
  const slaRate = total? Math.round((onTime/total)*100):0;

  $('#pageContent').innerHTML = `
    <div class="page-header"><div><h2>Reports</h2><p>Performance analytics</p></div>
      <button class="btn-outline" onclick="exportCSV()">⬇ Export CSV</button></div>
    <div class="stats">
      ${statCard('SLA Compliance', slaRate+'%', '📊')}
      ${statCard('Total Docs', total, '📁')}
      ${statCard('Completed', completed, '✅')}
      ${statCard('Overdue', byStatus.overdue, '🔴')}
    </div>
    <div class="grid-cols-2">
      <div class="card"><div class="card-header"><h3>By Type</h3></div><div class="card-body">${typeChart(docs)}</div></div>
      <div class="card"><div class="card-header"><h3>By Intended For</h3></div>
        <div class="card-body">${Object.entries(byAssignee).map(([k,v])=>`
          <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)">
            <span>${k}</span><b>${v}</b></div>`).join('')}</div></div>
    </div>
  `;
}

// ---------- Activity ----------
function renderActivity(){
  const logs = LS.get('dt_logs',[]);
  $('#pageContent').innerHTML = `
    <div class="page-header"><div><h2>Activity Log</h2><p>All system actions</p></div></div>
    <div class="card"><div class="card-body">
      ${logs.length ? logs.map(l=>`
        <div class="activity-item">
          <div class="activity-icon">🕒</div>
          <div class="activity-body">
            <div class="activity-title">${l.detail}</div>
            <div class="activity-meta">${l.user} · ${l.action} · ${new Date(l.at).toLocaleString()}</div>
          </div>
        </div>`).join('') : '<div class="empty">No activity yet</div>'}
    </div></div>
  `;
}

// ---------- Boot ----------
if(currentUser) showApp(); else showLogin();

/* ============================================================
   UPLOADS — Supabase real-time DB + Storage (added feature)
   Original code above is unchanged.
   ============================================================ */
(function(){
  const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.gif,.webp,.bmp,.svg";
  const ALLOWED_EXT = ["pdf","doc","docx","xls","xlsx","png","jpg","jpeg","gif","webp","bmp","svg"];

  let sb = null;
  let realtimeBound = false;

  function getClient(){
    if(sb) return sb;
    if(!window.supabase || !window.SUPABASE_URL || !window.SUPABASE_ANON_KEY
       || window.SUPABASE_URL.includes("YOUR-PROJECT-REF")){
      return null;
    }
    sb = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
    return sb;
  }

  function fmtSize(b){
    if(b == null) return "—";
    if(b < 1024) return b + " B";
    if(b < 1048576) return (b/1024).toFixed(1) + " KB";
    if(b < 1073741824) return (b/1048576).toFixed(1) + " MB";
    return (b/1073741824).toFixed(2) + " GB";
  }
  function extOf(name){ return (name.split(".").pop()||"").toLowerCase(); }

  // Per-row upload from the Documents table.
  // Opens a hidden file picker, uploads to the `documents` bucket and
  // inserts an `uploads` record tagged with the document title/ref.
  window.uploadDocFile = function(docId){
    const client = getClient();
    if(!client){ toast("Cloud not configured"); return; }
    const docs = LS.get('dt_docs', []);
    const doc = docs.find(x=>x.id===docId);
    if(!doc){ toast("Document not found"); return; }

    const input = document.createElement("input");
    input.type = "file"; input.accept = ACCEPT;
    input.style.display = "none";
    document.body.appendChild(input);
    input.onchange = async () => {
      const file = input.files && input.files[0];
      input.remove();
      if(!file) return;
      if(!ALLOWED_EXT.includes(extOf(file.name))){ toast("Unsupported file type"); return; }
      // Block duplicate reference doc upload (same file name already attached to this doc)
      const _tag = `[${doc.ref||doc.title}] ${file.name}`;
      const { data: _existing } = await client.from("uploads").select("id").eq("file_name", _tag).limit(1);
      if(_existing && _existing.length){ toast("This file is already uploaded for " + doc.title); return; }
      toast("Uploading…");
      const safeTitle = (doc.title||"doc").replace(/[^\w.\-]+/g,"_");
      const locFolder = canonicalLoc(doc.assignee) || sanitizeFolder(doc.assignee).toUpperCase();
      const path = `${locFolder}/${safeTitle}/${Date.now()}_${file.name.replace(/[^\w.\-]+/g,"_")}`;
      const { error: upErr } = await client.storage
        .from(window.SUPABASE_BUCKET).upload(path, file, {
          cacheControl: "3600", upsert: false, contentType: file.type || undefined
        });
      if(upErr){ toast("Upload failed: " + upErr.message); return; }
      const { data: pub } = client.storage.from(window.SUPABASE_BUCKET).getPublicUrl(path);
      const { error: dbErr } = await client.from("uploads").insert({
        file_name: `[${doc.ref||doc.title}] ${file.name}`,
        file_type: file.type || extOf(file.name),
        file_size: file.size,
        storage_path: path,
        storage_url: pub.publicUrl
      });
      if(dbErr){ toast("Saved file, DB record failed: " + dbErr.message); return; }
      try{
        const fid = driveFolderIdFor(doc.assignee);
        const dres = await driveUpload(file, fid, `[${doc.ref||doc.title}] ${file.name}`);
        if(dres && dres.skipped){ toast("Saved to cloud (Drive skipped: " + dres.reason + ")"); }
        else { toast("File uploaded for " + doc.title + " (Drive ✓)"); }
      }catch(e){ console.error(e); toast("Cloud OK, Drive failed: " + e.message); }
      try{
        const lres = await fsWriteFile(canonicalLoc(doc.assignee), file, `[${doc.ref||doc.title}] ${file.name}`);
        if(lres && lres.ok) toast("Also saved to local depot folder ("+lres.key+") ✓");
        else if(lres && lres.skipped) toast("Local depot save skipped: "+lres.reason);
      }catch(e){ console.error(e); toast("Local folder write failed: "+e.message); }
    };
    input.click();
  };

  // Inject the Uploads page renderer into the existing renderPage() map
  // by monkey-patching window.renderPage without removing original behavior.
  const _origRenderPage = window.renderPage || renderPage;
  window.renderPage = function(){
    if(currentPage === "uploads"){ return renderUploads(); }
    if(currentPage === "folders"){ return renderFolders(); }
    return _origRenderPage();
  };

  function renderUploads(){
    const client = getClient();
    $('#pageContent').innerHTML = `
      <div class="page-header">
        <div><h2>Uploads</h2><p>Upload documents to the cloud. Records sync in real time.</p></div>
      </div>
      ${!client ? `<div class="card"><div class="card-body">
        <b>Supabase not configured.</b> Open <code>supabase-config.js</code> and set
        <code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code>, then refresh.
        See <code>README.md</code> for setup steps.
      </div></div>` : ``}
      <div class="card">
        <div class="card-header"><h3>Upload a file</h3></div>
        <div class="card-body">
          <label style="margin-top:0">Intended For (folder)</label>
          <select id="upLoc">
            ${Object.keys(LOCATION_DRIVE_MAP).map(k=>`<option value="${k}">${k}</option>`).join("")}
          </select>
          <label>File</label>
          <input type="file" id="upFile" accept="${ACCEPT}" />
          <p class="hint" style="text-align:left;margin-top:8px">
            Allowed: PDF, DOCX, XLSX, images (PNG/JPG/GIF/WEBP/BMP/SVG).
            File will be saved under the selected location folder.
          </p>
          <div class="modal-actions" style="margin-top:10px">
            <button class="btn-primary" id="upBtn" ${!client?'disabled':''}>⬆ Upload</button>
          </div>
          <div id="upStatus" class="hint" style="text-align:left"></div>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><h3>Uploaded documents</h3></div>
        <div class="table-wrap"><table>
          <thead><tr>
            <th>File Name</th><th>Type</th><th>Size</th><th>Uploaded</th><th>Actions</th>
          </tr></thead>
          <tbody id="upRows"><tr><td colspan="5" class="empty">Loading…</td></tr></tbody>
        </table></div>
      </div>
      <p class="hint" style="text-align:left;margin-top:8px">
        Tip: Manage local & Drive folders sa <b>🗂️ Depot Folders</b> page sa sidebar.
      </p>
    `;

    if(!client) return;

    $('#upBtn').onclick = handleUpload;
    loadUploads();
    bindRealtime();
  }

  // Separate page: Depot Folders (Local folder links per location)
  function renderFolders(){
    $('#pageContent').innerHTML = `
      <div class="page-header">
        <div>
          <h2>Depot Folders</h2>
          <p>Manage local Windows folders per location.</p>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3>💾 Local Depot Folders <span class="hint" style="margin-left:6px;text-transform:none;letter-spacing:0">this device</span></h3>
        </div>
        <div class="card-body">
          <p class="depo-note">
            Link a local Windows folder for each location (e.g.
            <code>C:\\Users\\USER\\Desktop\\branched\\LUZON\\NORTH LUZON</code> for <b>2PAMPANGA</b>).
            Files you upload for that location are also saved to the linked folder.
            <span class="depo-note__meta">Chrome / Edge only</span>
          </p>
          <div id="fsLinks" class="depo-grid"></div>
        </div>
      </div>
    `;
    renderFsLinks();
  }



  async function renderFsLinks(){
    const wrap = $('#fsLinks'); if(!wrap) return;
    const locs = Object.keys(LOCATION_DRIVE_MAP);
    const rows = await Promise.all(locs.map(async loc => {
      const h = await fsLoadHandle(loc).catch(()=>null);
      const linked = !!h;
      const folderName = linked && h.name ? h.name : "";
      return `<div class="depo-card ${linked?"is-linked":"is-unlinked"}">
        <div class="depo-card__head">
          <span class="depo-card__name">${loc}</span>
          <span class="depo-card__status ${linked?"depo-card__status--on":"depo-card__status--off"}">
            <span class="depo-card__dot"></span>${linked ? "Linked" : "Not linked"}
          </span>
        </div>
        ${folderName ? `<div class="depo-card__folder" title="${folderName}">📁 ${folderName}</div>` : ""}
        <div class="depo-card__actions">
          <button class="btn-outline depo-card__btn" data-link="${loc}">${linked?"Re-link":"Link folder"}</button>
          ${linked?`<button class="btn-ghost depo-card__btn depo-card__btn--danger" data-unlink="${loc}">Unlink</button>`:""}
        </div>
      </div>`;
    }));
    wrap.innerHTML = rows.join("");
    wrap.querySelectorAll("[data-link]").forEach(b=>{
      b.onclick = async ()=>{ try{ await fsLinkLocation(b.dataset.link); renderFsLinks(); }catch(e){ toast("Link cancelled"); } };
    });
    wrap.querySelectorAll("[data-unlink]").forEach(b=>{
      b.onclick = async ()=>{ await fsDeleteHandle(b.dataset.unlink); toast("Unlinked "+b.dataset.unlink); renderFsLinks(); };
    });
  }

  async function handleUpload(){
    const client = getClient(); if(!client) return;
    const input = $('#upFile');
    const file = input.files && input.files[0];
    const status = $('#upStatus');
    if(!file){ status.textContent = "Please choose a file first."; return; }
    if(!ALLOWED_EXT.includes(extOf(file.name))){
      status.textContent = "Unsupported file type."; return;
    }
    // Block duplicate reference doc with the same file name
    const { data: _dup } = await client.from("uploads").select("id").eq("file_name", file.name).limit(1);
    if(_dup && _dup.length){
      status.textContent = "A file with this name is already uploaded.";
      toast("Duplicate file name");
      return;
    }
    status.textContent = "Uploading…";

    const rawLoc = ($('#upLoc') && $('#upLoc').value) || "misc";
    const loc = canonicalLoc(rawLoc) || sanitizeFolder(rawLoc).toUpperCase();
    const path = `${loc}/${Date.now()}_${file.name.replace(/[^\w.\-]+/g,"_")}`;
    const { error: upErr } = await client.storage
      .from(window.SUPABASE_BUCKET).upload(path, file, {
        cacheControl: "3600", upsert: false, contentType: file.type || undefined
      });
    if(upErr){ status.textContent = "Upload failed: " + upErr.message; return; }

    const { data: pub } = client.storage.from(window.SUPABASE_BUCKET).getPublicUrl(path);
    const url = pub.publicUrl;

    const { error: dbErr } = await client.from("uploads").insert({
      file_name: file.name,
      file_type: file.type || extOf(file.name),
      file_size: file.size,
      storage_path: path,
      storage_url: url
    });
    if(dbErr){ status.textContent = "Saved file, but DB record failed: " + dbErr.message; return; }

    status.textContent = "";
    input.value = "";
    try{
      const fid = driveFolderIdFor(loc);
      const dres = await driveUpload(file, fid, file.name);
      if(dres && dres.skipped){ toast("Uploaded to cloud (Drive skipped: " + dres.reason + ")"); }
      else { toast("File uploaded (Drive ✓)"); }
    }catch(e){ console.error(e); toast("Cloud OK, Drive failed: " + e.message); }
    try{
      const lres = await fsWriteFile(loc, file, file.name);
      if(lres && lres.ok) toast("Also saved to local depot folder ("+lres.key+") ✓");
      else if(lres && lres.skipped) toast("Local depot save skipped: "+lres.reason);
    }catch(e){ console.error(e); toast("Local folder write failed: "+e.message); }
    loadUploads();
  }

  async function loadUploads(){
    const client = getClient(); if(!client) return;
    const { data, error } = await client.from("uploads")
      .select("*").order("uploaded_at", { ascending: false });
    const tbody = $('#upRows'); if(!tbody) return;
    if(error){
      tbody.innerHTML = `<tr><td colspan="5" class="empty">Error: ${error.message}</td></tr>`;
      return;
    }
    if(!data || !data.length){
      tbody.innerHTML = `<tr><td colspan="5" class="empty">No uploads yet</td></tr>`;
      return;
    }
    tbody.innerHTML = data.map(r => `
      <tr>
        <td><b>${escapeHtml(r.file_name)}</b></td>
        <td>${escapeHtml(r.file_type||extOf(r.file_name))}</td>
        <td>${fmtSize(r.file_size)}</td>
        <td>${new Date(r.uploaded_at).toLocaleString()}</td>
        <td class="row-actions">
          <button class="btn-outline" onclick="downloadUpload('${r.id}')">⬇ Download</button>
          <button class="btn-ghost" onclick="deleteUpload('${r.id}','${encodeURIComponent(r.storage_path)}')">🗑️</button>
        </td>
      </tr>
    `).join("");
  }

  function escapeHtml(s){
    return String(s||"").replace(/[&<>"']/g, c => ({
      "&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"
    }[c]));
  }

  window.downloadUpload = async function(id){
    const client = getClient(); if(!client) return;
    const { data, error } = await client.from("uploads").select("*").eq("id", id).single();
    if(error || !data){ toast("Download failed"); return; }
    try{
      const { data: blob, error: dlErr } = await client.storage
        .from(window.SUPABASE_BUCKET).download(data.storage_path);
      if(dlErr) throw dlErr;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = data.file_name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(()=>URL.revokeObjectURL(a.href), 1000);
    } catch(e){
      // Fallback to public URL
      const a = document.createElement("a");
      a.href = data.storage_url; a.download = data.file_name;
      a.target = "_blank"; a.rel = "noopener";
      document.body.appendChild(a); a.click(); a.remove();
    }
  };

  window.deleteUpload = async function(id, encodedPath){
    if(!confirm("Delete this file?")) return;
    const client = getClient(); if(!client) return;
    const path = decodeURIComponent(encodedPath);
    await client.storage.from(window.SUPABASE_BUCKET).remove([path]);
    await client.from("uploads").delete().eq("id", id);
    toast("Deleted");
    loadUploads();
  };

  function bindRealtime(){
    if(realtimeBound) return;
    const client = getClient(); if(!client) return;
    client.channel("uploads-rt")
      .on("postgres_changes", { event: "*", schema: "public", table: "uploads" },
          () => { if(currentPage === "uploads") loadUploads(); })
      .subscribe();
    realtimeBound = true;
  }

  // View all uploaded reference docs attached to a single document
  window.viewDocFiles = async function(docId){
    const client = getClient();
    if(!client){ toast("Cloud not configured"); return; }
    const docs = LS.get('dt_docs', []);
    const doc = docs.find(x=>x.id===docId);
    if(!doc){ toast("Document not found"); return; }
    const tag = `[${doc.ref||doc.title}] `;
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.innerHTML = `
      <div class="modal-card">
        <div class="modal-header">
          <h3>📂 Files for "${escapeHtml(doc.title)}"</h3>
          <button class="icon-btn" data-close>✕</button>
        </div>
        <div class="modal-body">
          <div id="vdfDrive" style="margin-bottom:10px"></div>
          <div id="vdfList"><div class="empty">Loading…</div></div>
        </div>
      </div>`;
    document.body.appendChild(modal);
    modal.querySelector('[data-close]').onclick = ()=>modal.remove();
    modal.onclick = (e)=>{ if(e.target===modal) modal.remove(); };
    const _driveUrl = driveLinkFor(doc.assignee);
    const _driveEl = modal.querySelector('#vdfDrive');
    if(_driveEl){
      _driveEl.innerHTML = _driveUrl
        ? `<a class="btn-primary" href="${_driveUrl}" target="_blank" rel="noopener">📂 Open ${escapeHtml(doc.assignee||"")} folder in Google Drive ↗</a>`
        : `<div class="hint" style="text-align:left">No Drive folder link configured for "${escapeHtml(doc.assignee||"—")}". Add it in <code>script.js</code> → <code>LOCATION_DRIVE_MAP</code>.</div>`;
    }

    const { data, error } = await client.from("uploads")
      .select("*").like("file_name", tag.replace(/[%_]/g, m=>"\\"+m) + "%")
      .order("uploaded_at", { ascending: false });
    const list = modal.querySelector('#vdfList');
    if(error){ list.innerHTML = `<div class="empty">Error: ${escapeHtml(error.message)}</div>`; return; }
    if(!data || !data.length){ list.innerHTML = `<div class="empty">No files uploaded for this document yet</div>`; return; }
    list.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>File Name</th><th>Size</th><th>Uploaded</th><th>Actions</th></tr></thead>
      <tbody>${data.map(r=>`
        <tr>
          <td><b>${escapeHtml(r.file_name)}</b></td>
          <td>${fmtSize(r.file_size)}</td>
          <td>${new Date(r.uploaded_at).toLocaleString()}</td>
          <td class="row-actions">
            <button class="btn-outline" onclick="downloadUpload('${r.id}')">⬇ Download</button>
          </td>
        </tr>`).join("")}</tbody></table></div>`;
  };

})();
