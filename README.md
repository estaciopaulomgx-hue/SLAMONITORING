# DocTrack — Document Monitoring & SLA System

Cloud-connected version with accounts that work on any device,
real-time synchronization, and User Management.

## No setup needed
The cloud backend is already provisioned. Open `index.html`.

## Default Administrator
- Email: **admin@dms.com**
- Password: **admin123**

## Files
| File | Purpose |
|---|---|
| `index.html` | App shell |
| `style.css` | Styles |
| `script.js` | Original app logic (UNCHANGED) |
| `sync.js` | Real-time cloud sync (UNCHANGED) |
| `users.js` | User Management module (UNCHANGED) |
| `csv-converter.js` | **NEW v2** — Auto PDF/File → CSV + styled XLSX |
| `supabase-config.js` | Cloud credentials |
| `supabase-setup.sql` | Reference schema |

## Auto conversion on upload  (NEW — v2)

Every file uploaded via the **📤 Upload** button in the Documents
table (the yellow-highlighted action) is automatically converted to:

1. `<name>.csv`
2. `<name>.xlsx` — styled to match **REFERENC_CSV.xlsx** exactly:
   red header fill, bold Calibri, thin borders, correct column widths,
   date cells formatted `m/d/yyyy`.

Template header order (identical to reference):

```
DATE | WHSE | CATALOG | DESCRIPTION | UoM | OTY | ALLOC QTY | LOT | SERIAL | EXP DATE
```

### Supported inputs
- `.xlsx` / `.xls` / `.csv` / `.tsv` / `.txt` — SheetJS
- `.pdf` — pdf.js text extraction with **X-coordinate column clustering**
  (finds the header row, snaps every data cell to the nearest header
  column, handles multi-word cells).

### How it works
- Column names are matched header-aware with common synonyms
  (`Item Code → CATALOG`, `Quantity → OTY`, `Expiration → EXP DATE`,
  `Warehouse → WHSE`, etc.).
- Both files are uploaded to the same Supabase folder as the source
  and downloaded locally to your device.
- Non-invasive: `script.js`, `sync.js`, `users.js` are unchanged.
  `index.html` only adds one `<script src="csv-converter.js">` tag.

## Admin: User Status Report by Depot (NEW)

On the **Reports** page (admin only), a new "User Status Report" section shows every user with Total / In Transit / Due / Overdue / Completed / SLA%.
Filter by **Depot**, by **User**, and by **Status**. Export the filtered report as CSV.
Admin reads all users' documents from the cloud (app_state `dt_docs::<userId>` rows) — non-invasive, no existing file modified except one script tag in index.html (`admin-reports.js`).
