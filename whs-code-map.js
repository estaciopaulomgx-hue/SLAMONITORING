/* ============================================================
   DocTrack — WHS Code Display Mapping (NON-INVASIVE)
   ------------------------------------------------------------
   Displays the corresponding NEW WHS code in place of the
   original depot code EVERYWHERE it appears in the UI, without
   modifying script.js / sync.js / users.js / csv-converter.js /
   uppercase.js / admin-reports.js logic.

       1SAUYO         →  1MSAU
       1MEXAMINER     →  1MEXA
       1BULACAN       →  1BUL
       2PAMPANGA      →  2ITANG
       3LAGUNA        →  3ITLAG
       4ITTACLOBAN    →  4ITTAC
       4ITILOILO      →  4ITILO
       4ITCEBU        →  4ITCEB
       4ITBACOLOD     →  4ITBAC
       5ITCAGAYANDERO →  5ITCDO
       5ITDAVO        →  5ITDVO
       5ITZAMBOANGA   →  5ITZAM

   SAFETY:
   • <option value="..."> and <input .value> are NEVER mutated,
     so LOCATION_DRIVE_MAP, Supabase storage paths, and every
     existing DB row keep working — only the *displayed* text
     changes.
   • A reverse alias (window.WHS_CODE_ALIAS_REVERSE) lets
     driveLinkFor() in script.js still resolve the new codes
     back to the original keys when needed.
   ============================================================ */
(function () {
  "use strict";

  var MAP = {
    "1SAUYO":         "1MSAU",
    "1MEXAMINER":     "1MEXA",
    "1BULACAN":       "1BUL",
    "2PAMPANGA":      "2ITANG",
    "3LAGUNA":        "3ITLAG",
    "4ITTACLOBAN":    "4ITTAC",
    "4ITILOILO":      "4ITILO",
    "4ITCEBU":        "4ITCEB",
    "4ITBACOLOD":     "4ITBAC",
    "5ITCAGAYANDERO": "5ITCDO",
    "5ITDAVO":        "5ITDVO",
    "5ITZAMBOANGA":   "5ITZAM"
  };
  window.WHS_CODE_MAP = MAP;

  // Reverse table: NEW code → ORIGINAL key (used by driveLinkFor).
  var REV = {};
  Object.keys(MAP).forEach(function (k) { REV[MAP[k]] = k; });
  window.WHS_CODE_ALIAS_REVERSE = REV;

  // Longest-first so 5ITCAGAYANDERO is matched before 5ITDAVO.
  var KEYS = Object.keys(MAP).sort(function (a, b) { return b.length - a.length; });
  var RE = new RegExp("\\b(" + KEYS.join("|") + ")\\b", "gi");

  function replaceStr(s) {
    if (typeof s !== "string" || !s) return s;
    RE.lastIndex = 0;
    return s.replace(RE, function (m) { return MAP[m.toUpperCase()] || m; });
  }

  /* ---------- Rewrite displayed text nodes only ---------- */
  var SKIP_TAGS = { SCRIPT:1, STYLE:1, NOSCRIPT:1, TEXTAREA:1, INPUT:1, CODE:1, PRE:1 };

  function walk(node) {
    if (!node) return;
    if (node.nodeType === 3) { // TEXT_NODE
      var v = node.nodeValue;
      if (v) {
        RE.lastIndex = 0;
        if (RE.test(v)) {
          var nv = replaceStr(v);
          if (nv !== v) node.nodeValue = nv;
        }
      }
      return;
    }
    if (node.nodeType !== 1) return;
    var tag = node.tagName;
    if (SKIP_TAGS[tag]) {
      // For <option>, still rewrite the visible label but keep .value untouched
      if (tag === "OPTION") {
        var t = node.textContent;
        var nt = replaceStr(t);
        if (nt !== t) node.textContent = nt;
      }
      return;
    }
    var c = node.childNodes;
    for (var i = 0; i < c.length; i++) walk(c[i]);
  }

  function runOnce() { try { walk(document.body); } catch (e) {} }

  var scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    (window.requestAnimationFrame || function (fn) { setTimeout(fn, 16); })(function () {
      scheduled = false;
      runOnce();
    });
  }

  function startObserver() {
    if (!document.body) return;
    runOnce();
    var mo = new MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        var m = muts[i];
        if (m.type === "characterData" || (m.addedNodes && m.addedNodes.length)) {
          schedule();
          return;
        }
      }
    });
    mo.observe(document.body, { childList: true, characterData: true, subtree: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startObserver);
  } else {
    startObserver();
  }
})();
