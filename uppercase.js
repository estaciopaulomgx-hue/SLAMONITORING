/* ============================================================
   DocTrack — Global UPPERCASE module (NEW — non-invasive)
   ------------------------------------------------------------
   Converts ALL displayed text and ALL text typed into inputs /
   textareas to UPPERCASE — automatically, everywhere.

   IMPORTANT: Does NOT modify, remove, or change any existing
   logic in script.js / sync.js / users.js / csv-converter.js.
   It only ADDS:
     1. A CSS rule (text-transform: uppercase) so every piece
        of rendered text displays in uppercase.
     2. A global "input" listener that converts what the user
        types to uppercase in real time (caret position kept).

   SAFETY EXCLUSIONS (so no existing behavior breaks):
     - <input type="email">    → NOT uppercased (emails are
       case-sensitive in the app's login/signup matching).
     - <input type="password"> → NOT uppercased (passwords
       must stay exactly as typed).
     - <input type="date/number/file/etc."> → untouched.
   ============================================================ */
(function () {
  "use strict";

  /* ---------- 1) DISPLAY: uppercase every rendered text ---------- */
  (function injectUppercaseStyles() {
    if (document.getElementById("uc-styles")) return;
    var st = document.createElement("style");
    st.id = "uc-styles";
    st.textContent = [
      /* Everything displayed is uppercase */
      "body, body * { text-transform: uppercase; }",
      /* Keep emails & passwords displayed as-is (functional data) */
      "input[type='email'], input[type='password'] { text-transform: none; }",
      /* Placeholders uppercase too */
      "::placeholder { text-transform: uppercase; }",
      "input[type='email']::placeholder { text-transform: uppercase; }"
    ].join("\n");
    document.head.appendChild(st);
  })();

  /* ---------- 2) INPUT: convert typed text to uppercase ---------- */
  // Only these are transformed; email/password/date/etc. are skipped
  var TEXT_TYPES = ["text", "search", "tel", "url"];

  function shouldUppercase(el) {
    if (!el) return false;
    var tag = (el.tagName || "").toUpperCase();
    if (tag === "TEXTAREA") return true;
    if (tag !== "INPUT") return false;
    var type = (el.getAttribute("type") || "text").toLowerCase();
    return TEXT_TYPES.indexOf(type) !== -1;
  }

  document.addEventListener("input", function (e) {
    var el = e.target;
    if (!shouldUppercase(el)) return;
    var v = el.value;
    if (typeof v !== "string") return;
    var upper = v.toUpperCase();
    if (upper === v) return; // already uppercase — do nothing

    // Preserve caret position so typing feels unchanged
    var start = null, end = null;
    try { start = el.selectionStart; end = el.selectionEnd; } catch (_) {}
    el.value = upper;
    if (start !== null && end !== null) {
      try { el.setSelectionRange(start, end); } catch (_) {}
    }
  }, true);

  /* ---------- 3) PASTE / AUTOFILL safety net ---------- */
  // Some browsers autofill or paste without a normal input event;
  // this catches those on change as well.
  document.addEventListener("change", function (e) {
    var el = e.target;
    if (!shouldUppercase(el)) return;
    if (typeof el.value === "string" && el.value !== el.value.toUpperCase()) {
      el.value = el.value.toUpperCase();
    }
  }, true);
})();
