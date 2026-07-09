/* ============================================================
   DocTrack — Auto PDF/File → CSV + Excel Converter (v2)
   ------------------------------------------------------------
   For EVERY file uploaded via the row-level 📤 Upload button
   in the Documents table (the yellow-highlighted action), this
   module ALSO produces a CSV **and** a styled XLSX that match
   the reference Excel template EXACTLY:

     DATE | WHSE | CATALOG | DESCRIPTION | UoM | OTY |
     ALLOC QTY | LOT | SERIAL | EXP DATE
     (red header row, bold, thin borders — matches REFERENC_CSV.xlsx)

   Supported inputs:
     - .xlsx / .xls / .csv / .tsv / .txt   → SheetJS
     - .pdf                                → pdf.js text extraction
                                             with X-coordinate column
                                             clustering (much better
                                             row/column recovery)

   Outputs (both):
     - <name>.csv  — plain CSV, template header order
     - <name>.xlsx — styled Excel copy (red header, borders)

   Both files are uploaded to the same Supabase bucket / folder
   as the source, and locally downloaded to your device.

   Non-invasive: does NOT modify script.js / sync.js / users.js.
   ============================================================ */
(function () {
  "use strict";

  // ---- Reference Excel template (headers EXACT — includes "OTY" as in
  //      the original REFERENC_CSV.xlsx). Change to "QTY" only if you
  //      also rename the header in your master template. ------------
  const CSV_HEADERS = [
    "DATE","WHSE","CATALOG","DESCRIPTION","UoM","OTY",
    "ALLOC QTY","LOT","SERIAL","EXP DATE"
  ];
  const COL_WIDTHS = [16, 11, 22, 49, 8, 8, 12, 15, 15, 19];

  // Normalized-header → canonical column (many synonyms)
  const SYNONYMS = {
    "DATE":"DATE","TXNDATE":"DATE","TRANSACTIONDATE":"DATE","POSTINGDATE":"DATE",
    "DOCDATE":"DATE","ISSUEDATE":"DATE","SHIPDATE":"DATE",

    "WHSE":"WHSE","WAREHOUSE":"WHSE","WH":"WHSE","LOCATION":"WHSE",
    "DEPOT":"WHSE","BRANCH":"WHSE","SITE":"WHSE","FROMWHSE":"WHSE","FROM":"WHSE",

    "CATALOG":"CATALOG","CATALOGUE":"CATALOG","CATALOGNO":"CATALOG","CATNO":"CATALOG",
    "ITEM":"CATALOG","ITEMCODE":"CATALOG","ITEMNO":"CATALOG","ITEMNUMBER":"CATALOG",
    "SKU":"CATALOG","PARTNO":"CATALOG","PARTNUMBER":"CATALOG",
    "PRODUCTCODE":"CATALOG","PRODUCTNO":"CATALOG","MATERIAL":"CATALOG","MATERIALCODE":"CATALOG",
    "MODEL":"CATALOG","CODE":"CATALOG",

    "DESCRIPTION":"DESCRIPTION","DESC":"DESCRIPTION","ITEMDESCRIPTION":"DESCRIPTION",
    "PRODUCTDESCRIPTION":"DESCRIPTION","PRODUCT":"DESCRIPTION","NAME":"DESCRIPTION",
    "MATERIALDESCRIPTION":"DESCRIPTION","DETAILS":"DESCRIPTION",

    "UOM":"UoM","UNIT":"UoM","UNITOFMEASURE":"UoM","UM":"UoM","UNITS":"UoM","MEASURE":"UoM",

    "OTY":"OTY","QTY":"OTY","QUANTITY":"OTY","QTYSHIPPED":"OTY","SHIPQTY":"OTY",
    "QTYORDERED":"OTY","QUANTITYORDERED":"OTY","QUANTITYSHIPPED":"OTY","QTYISSUED":"OTY",

    "ALLOCQTY":"ALLOC QTY","ALLOCATEDQTY":"ALLOC QTY","ALLOCATED":"ALLOC QTY",
    "ALLOCATION":"ALLOC QTY","ALLOCQUANTITY":"ALLOC QTY","QTYALLOCATED":"ALLOC QTY",

    "LOT":"LOT","LOTNO":"LOT","LOTNUMBER":"LOT","BATCH":"LOT","BATCHNO":"LOT",
    "BATCHNUMBER":"LOT","LOTCODE":"LOT","LOTID":"LOT",

    "SERIAL":"SERIAL","SERIALNO":"SERIAL","SERIALNUMBER":"SERIAL","SN":"SERIAL",
    "SERIALID":"SERIAL",

    "EXPDATE":"EXP DATE","EXPIRY":"EXP DATE","EXPIRYDATE":"EXP DATE","EXPIRATION":"EXP DATE",
    "EXPIRATIONDATE":"EXP DATE","EXP":"EXP DATE","BESTBEFORE":"EXP DATE","BB":"EXP DATE",
    "EXPIRESON":"EXP DATE"
  };
  function norm(s){ return String(s==null?"":s).toUpperCase().replace(/[^A-Z0-9]/g,""); }
  function canonHeader(raw){
    const n = norm(raw);
    if (!n) return null;
    if (SYNONYMS[n]) return SYNONYMS[n];
    for (const h of CSV_HEADERS) if (norm(h) === n) return h;
    return null;
  }

  // ---- Value formatters ----
  function pad(n){ return n<10 ? "0"+n : ""+n; }
  function toDate(v){
    if (v == null || v === "") return null;
    if (v instanceof Date && !isNaN(v)) return v;
    if (typeof v === "number" && v > 20000 && v < 80000){
      const ms = Math.round((v - 25569) * 86400 * 1000);
      const d  = new Date(ms);
      return isNaN(d) ? null : d;
    }
    const s = String(v).trim();
    // M/D/YYYY, YYYY-MM-DD, D-MMM-YYYY, etc.
    let m;
    if ((m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/))){
      const yr = m[3].length===2 ? (2000+parseInt(m[3],10)) : parseInt(m[3],10);
      const d = new Date(yr, parseInt(m[1],10)-1, parseInt(m[2],10));
      return isNaN(d) ? null : d;
    }
    if ((m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/))){
      const d = new Date(parseInt(m[1],10), parseInt(m[2],10)-1, parseInt(m[3],10));
      return isNaN(d) ? null : d;
    }
    const d = new Date(s);
    return (isNaN(d) || !/\d/.test(s)) ? null : d;
  }
  function fmtDate(v){
    const d = toDate(v);
    if (!d) return v==null ? "" : String(v);
    return `${pad(d.getMonth()+1)}/${pad(d.getDate())}/${d.getFullYear()}`;
  }
  function toNum(v){
    if (v == null || v === "") return "";
    if (typeof v === "number") return v;
    const s = String(v).replace(/,/g,"").trim();
    if (/^-?\d+(\.\d+)?$/.test(s)) return parseFloat(s);
    return v;
  }
  function cellStr(v){
    if (v == null) return "";
    if (v instanceof Date && !isNaN(v)) return fmtDate(v);
    return String(v);
  }
  function coerce(header, v){
    if (v == null || v === "") return "";
    if (header === "DATE" || header === "EXP DATE") return fmtDate(v);
    if (header === "OTY"  || header === "ALLOC QTY") return toNum(v);
    return cellStr(v);
  }

  // ---- CSV writer ----
  function csvEscape(v){
    const s = String(v==null ? "" : v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g,'""')}"` : s;
  }
  function rowsToCSV(rows){
    const out = [CSV_HEADERS.join(",")];
    for (const r of rows){
      out.push(CSV_HEADERS.map(h => csvEscape(r[h] == null ? "" : r[h])).join(","));
    }
    return out.join("\r\n") + "\r\n";
  }

  // ---- Styled XLSX writer (matches REFERENC_CSV.xlsx look) ----
  function rowsToXLSX(rows){
    const XLSXStyle = window.XLSX_STYLE || window.XLSX;
    if (!XLSXStyle) return null;
    const aoa = [CSV_HEADERS].concat(rows.map(r => CSV_HEADERS.map(h => {
      const v = r[h];
      if (v === "" || v == null) return "";
      if (h === "DATE" || h === "EXP DATE"){
        const d = toDate(v); return d || v;
      }
      if (h === "OTY" || h === "ALLOC QTY"){
        const n = toNum(v); return n === "" ? "" : n;
      }
      return v;
    })));
    const ws = XLSXStyle.utils.aoa_to_sheet(aoa, { cellDates:true });
    ws["!cols"] = COL_WIDTHS.map(w => ({ wch: w }));

    // Header styling (red fill, bold, borders, centered) — needs xlsx-js-style
    const border = { style:"thin", color:{ rgb:"000000" } };
    const headerStyle = {
      font: { bold:true, color:{ rgb:"FFFFFF" }, sz:11, name:"Calibri" },
      fill: { patternType:"solid", fgColor:{ rgb:"FF0000" } },
      alignment: { horizontal:"center", vertical:"center" },
      border: { top:border, bottom:border, left:border, right:border }
    };
    const bodyStyle = {
      font: { sz:11, name:"Calibri" },
      alignment: { vertical:"center" },
      border: { top:border, bottom:border, left:border, right:border }
    };
    const dateStyle = Object.assign({}, bodyStyle, {
      numFmt:"m/d/yyyy",
      alignment:{ horizontal:"center", vertical:"center" }
    });
    const numStyle = Object.assign({}, bodyStyle, {
      alignment:{ horizontal:"center", vertical:"center" }
    });

    const range = XLSXStyle.utils.decode_range(ws["!ref"]);
    for (let R = range.s.r; R <= range.e.r; R++){
      for (let C = range.s.c; C <= range.e.c; C++){
        const addr = XLSXStyle.utils.encode_cell({ r:R, c:C });
        if (!ws[addr]) ws[addr] = { t:"s", v:"" };
        if (R === 0){ ws[addr].s = headerStyle; continue; }
        const h = CSV_HEADERS[C];
        if (h === "DATE" || h === "EXP DATE") ws[addr].s = dateStyle;
        else if (h === "OTY" || h === "ALLOC QTY") ws[addr].s = numStyle;
        else ws[addr].s = bodyStyle;
      }
    }

    const wb = XLSXStyle.utils.book_new();
    XLSXStyle.utils.book_append_sheet(wb, ws, "Sheet1");
    const wbout = XLSXStyle.write(wb, { bookType:"xlsx", type:"array", cellStyles:true });
    return new Blob([wbout], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
  }

  // ---- Dynamic CDN loaders ----
  function loadScript(src){
    return new Promise((res, rej) => {
      if ([...document.scripts].some(s => s.src === src)) return res();
      const s = document.createElement("script");
      s.src = src; s.async = true;
      s.onload = () => res();
      s.onerror = () => rej(new Error("Failed to load " + src));
      document.head.appendChild(s);
    });
  }
  // xlsx-js-style bundles SheetJS + full style support in the same global (XLSX)
  async function ensureXLSX(){
    if (window.XLSX && (window.XLSX.write || window.XLSX.writeFile)) return window.XLSX;
    await loadScript("https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js");
    return window.XLSX;
  }
  async function ensurePDFJS(){
    if (window.pdfjsLib) return window.pdfjsLib;
    await loadScript("https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js");
    if (window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions){
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
    }
    return window.pdfjsLib;
  }

  // ---- Table detection from an array-of-arrays ----
  function extractFromAOA(aoa){
    if (!aoa || !aoa.length) return [];
    let bestIdx = -1, bestMap = null, bestScore = 0;
    const scan = Math.min(aoa.length, 40);
    for (let i = 0; i < scan; i++){
      const row = aoa[i] || [];
      const map = {}; let score = 0;
      row.forEach((cell, c) => {
        const canon = canonHeader(cell);
        if (canon && !(canon in map)){ map[canon] = c; score++; }
      });
      if (score > bestScore){ bestScore = score; bestMap = map; bestIdx = i; }
    }
    if (bestScore < 3 || !bestMap) return [];
    const out = [];
    for (let i = bestIdx + 1; i < aoa.length; i++){
      const row = aoa[i] || [];
      if (!row.some(v => v !== null && v !== undefined && String(v).trim() !== "")) continue;
      const rec = {}; let any = false;
      for (const h of CSV_HEADERS){
        const c = bestMap[h];
        let v = (c == null) ? "" : row[c];
        v = coerce(h, v);
        rec[h] = v;
        if (v !== "" && v !== 0) any = true;
        if (v === 0) any = true;
      }
      if (any) out.push(rec);
    }
    return out;
  }

  // ---- Spreadsheet parser ----
  async function parseSpreadsheet(file){
    const XLSX = await ensureXLSX();
    const buf  = await file.arrayBuffer();
    const wb   = XLSX.read(buf, { type:"array", cellDates:true });
    const all  = [];
    for (const name of wb.SheetNames){
      const ws  = wb.Sheets[name];
      const aoa = XLSX.utils.sheet_to_json(ws, { header:1, raw:true, defval:"" });
      const rows = extractFromAOA(aoa);
      all.push(...rows);
    }
    return all;
  }

  // ---- Improved PDF parser -----------------------------------------
  // Strategy:
  //   1. Extract text items (each with x, y, width) per page.
  //   2. Group items by Y (visual rows) using a tolerance.
  //   3. Detect the header row by matching template columns.
  //   4. Use header X-centers as anchor columns for every row below;
  //      assign each item to the nearest column anchor.
  //   5. Assemble AOA and reuse extractFromAOA to build records.
  // ------------------------------------------------------------------
  async function parsePDF(file){
    const pdfjs = await ensurePDFJS();
    const buf   = await file.arrayBuffer();
    const pdf   = await pdfjs.getDocument({ data: buf }).promise;
    const collected = [];

    for (let p = 1; p <= pdf.numPages; p++){
      const page = await pdf.getPage(p);
      const tc   = await page.getTextContent();
      const items = tc.items
        .filter(it => it.str && it.str.trim() !== "")
        .map(it => ({
          s: it.str.trim(),
          x: it.transform[4],
          y: it.transform[5],
          w: it.width || (it.str.length * 4)
        }));
      if (!items.length) continue;

      // Cluster into visual rows by Y
      items.sort((a,b) => b.y - a.y);
      const rows = [];
      const yTol = 3;
      for (const it of items){
        let row = rows.length ? rows[rows.length-1] : null;
        if (!row || Math.abs(row.y - it.y) > yTol){
          row = { y: it.y, items: [] };
          rows.push(row);
        }
        row.items.push(it);
      }
      rows.forEach(r => r.items.sort((a,b) => a.x - b.x));

      // Locate header row (max matches against CSV_HEADERS)
      let headerRowIdx = -1, headerScore = 0, headerAnchors = null;
      for (let i = 0; i < Math.min(rows.length, 60); i++){
        const cells = mergeAdjacent(rows[i].items);
        const anchors = {}; let sc = 0;
        for (const cell of cells){
          const canon = canonHeader(cell.s);
          if (canon && !(canon in anchors)){
            anchors[canon] = cell.x + cell.w / 2;
            sc++;
          }
        }
        if (sc > headerScore){ headerScore = sc; headerRowIdx = i; headerAnchors = anchors; }
      }

      if (headerScore >= 3 && headerAnchors){
        // Ordered anchors (X positions) for template columns present
        const cols = CSV_HEADERS
          .filter(h => headerAnchors[h] != null)
          .map(h => ({ h, x: headerAnchors[h] }))
          .sort((a,b) => a.x - b.x);

        const aoa = [ cols.map(c => c.h) ];
        for (let i = headerRowIdx + 1; i < rows.length; i++){
          const merged = mergeAdjacent(rows[i].items);
          if (!merged.length) continue;
          const buckets = cols.map(() => []);
          for (const cell of merged){
            const cx = cell.x + cell.w / 2;
            let best = 0, bestD = Infinity;
            for (let k = 0; k < cols.length; k++){
              const d = Math.abs(cx - cols[k].x);
              if (d < bestD){ bestD = d; best = k; }
            }
            buckets[best].push(cell.s);
          }
          aoa.push(buckets.map(b => b.join(" ").trim()));
        }
        collected.push(...extractFromAOA(aoa));
        continue;
      }

      // Fallback: naive text-row extraction
      const naive = rows.map(r => mergeAdjacent(r.items).map(c => c.s));
      collected.push(...extractFromAOA(naive));
    }
    return collected;
  }

  // Merge items that are visually adjacent on the same row into one cell.
  function mergeAdjacent(items){
    if (!items.length) return [];
    const gap = 4; // px in PDF units — same-cell gap threshold
    const out = [];
    let cur = { s: items[0].s, x: items[0].x, w: items[0].w };
    for (let i = 1; i < items.length; i++){
      const it = items[i];
      const endCur = cur.x + cur.w;
      if (it.x - endCur < gap){
        cur.s += (it.x - endCur > 1 ? " " : "") + it.s;
        cur.w = (it.x + it.w) - cur.x;
      } else {
        out.push(cur);
        cur = { s: it.s, x: it.x, w: it.w };
      }
    }
    out.push(cur);
    return out;
  }

  // ---- File → rows dispatcher ----
  async function fileToRows(file){
    const name = (file.name||"").toLowerCase();
    const ext  = name.split(".").pop();
    if (["xlsx","xls","xlsm","xlsb","csv","tsv","txt"].includes(ext)){
      try { return await parseSpreadsheet(file); }
      catch(e){ console.warn("[CSV] spreadsheet parse failed:", e); return []; }
    }
    if (ext === "pdf"){
      try { return await parsePDF(file); }
      catch(e){ console.warn("[CSV] pdf parse failed:", e); return []; }
    }
    return [];
  }

  // ---- Supabase upload helper ----
  function sanitizeFolder(s){ return String(s||"misc").trim().replace(/[^\w.\-]+/g,"_") || "misc"; }
  function getClient(){
    return (window.supabase && window.SUPABASE_URL)
      ? window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY)
      : null;
  }
  async function uploadBlob(doc, blob, filename, tagSuffix){
    const client = getClient();
    if (!client) return { ok:false, reason:"no-client" };
    const tag = `[${doc.ref||doc.title}] ${filename}${tagSuffix||""}`;
    const { data: existing } = await client.from("uploads").select("id").eq("file_name", tag).limit(1);
    if (existing && existing.length) return { ok:true, skipped:true };

    const safeTitle = (doc.title||"doc").replace(/[^\w.\-]+/g,"_");
    const locFolder = sanitizeFolder(doc.assignee).toUpperCase();
    const path = `${locFolder}/${safeTitle}/${Date.now()}_${filename.replace(/[^\w.\-]+/g,"_")}`;

    const { error: upErr } = await client.storage.from(window.SUPABASE_BUCKET)
      .upload(path, blob, { cacheControl:"3600", upsert:false, contentType: blob.type });
    if (upErr) return { ok:false, reason: upErr.message };

    const { data: pub } = client.storage.from(window.SUPABASE_BUCKET).getPublicUrl(path);
    const { error: dbErr } = await client.from("uploads").insert({
      file_name: tag, file_type: blob.type, file_size: blob.size,
      storage_path: path, storage_url: pub.publicUrl
    });
    if (dbErr) return { ok:false, reason: dbErr.message };
    return { ok:true, url: pub.publicUrl };
  }

  function downloadBlob(name, blob){
    try {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 200);
    } catch(e){ console.warn("[CSV] download failed:", e); }
  }

  // ---- Core convert pipeline ----
  async function convertAndSave(doc, file){
    try {
      await ensureXLSX(); // xlsx-js-style is needed for both parsing + styled write
      let rows = await fileToRows(file);
      if (!Array.isArray(rows)) rows = [];

      const base = (file.name||"file").replace(/\.[^.]+$/,"");
      const csvName  = `${base}.csv`;
      const xlsxName = `${base}.xlsx`;

      const csvText = rowsToCSV(rows);
      const csvBlob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
      const xlsxBlob= rowsToXLSX(rows);

      const rCsv  = await uploadBlob(doc, csvBlob, csvName, " (auto)");
      const rXlsx = xlsxBlob ? await uploadBlob(doc, xlsxBlob, xlsxName, " (auto)") : null;

      downloadBlob(csvName, csvBlob);
      if (xlsxBlob) downloadBlob(xlsxName, xlsxBlob);

      if (typeof window.toast === "function"){
        const nRows = rows.length;
        if (nRows === 0){
          window.toast("CSV/XLSX generated (0 rows — no table detected in file)");
        } else if (rCsv.ok && (!rXlsx || rXlsx.ok)){
          window.toast(`Converted → CSV + XLSX (${nRows} row${nRows===1?"":"s"}) ✓`);
        } else {
          const reason = (rCsv && rCsv.reason) || (rXlsx && rXlsx.reason) || "";
          window.toast("Converted locally (cloud save failed: " + reason + ")");
        }
      }
    } catch (e){
      console.error("[CSV] conversion failed:", e);
      if (typeof window.toast === "function") window.toast("Conversion failed: " + e.message);
    }
  }

  // ---- Non-invasive hook on window.uploadDocFile ----
  function install(){
    if (typeof window.uploadDocFile !== "function") return false;
    if (window.uploadDocFile.__csvWrapped) return true;
    const original = window.uploadDocFile;
    const wrapped  = function(docId){
      let doc = null;
      try {
        const docs = JSON.parse(localStorage.getItem("dt_docs") || "[]");
        doc = docs.find(x => x && x.id === docId) || null;
      } catch {}
      const obs = new MutationObserver(muts => {
        for (const m of muts){
          for (const n of m.addedNodes){
            if (n && n.tagName === "INPUT" && n.type === "file"){
              n.addEventListener("change", () => {
                const f = n.files && n.files[0];
                if (f && doc) convertAndSave(doc, f);
              }, { once:true, capture:true });
            }
          }
        }
      });
      obs.observe(document.body, { childList:true });
      setTimeout(() => obs.disconnect(), 60_000);
      return original.apply(this, arguments);
    };
    wrapped.__csvWrapped = true;
    window.uploadDocFile = wrapped;
    return true;
  }
  if (!install()){
    let tries = 0;
    const t = setInterval(() => { tries++; if (install() || tries > 100) clearInterval(t); }, 100);
  }

  // Public helpers
  window.DocTrackCSV = {
    HEADERS: CSV_HEADERS,
    convert: convertAndSave,
    fileToRows, rowsToCSV, rowsToXLSX
  };
})();
