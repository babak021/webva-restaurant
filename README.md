<div align="center">

# RestaurantOS · رستوران‌یار

**Persian restaurant management system: tables, POS, kitchen, inventory and accounting**<br>سامانهٔ فارسی مدیریت رستوران: میز، صندوق، آشپزخانه، انبار و حسابداری

![platform](https://img.shields.io/badge/platform-Windows-0078D6?style=flat-square&logo=windows&logoColor=white) ![Electron](https://img.shields.io/badge/Electron-desktop-47848F?style=flat-square&logo=electron&logoColor=white) ![Node.js](https://img.shields.io/badge/Node.js-Express-339933?style=flat-square&logo=nodedotjs&logoColor=white) ![SQLite](https://img.shields.io/badge/SQLite-local%20DB-003B57?style=flat-square&logo=sqlite&logoColor=white) ![demo](https://img.shields.io/badge/demo-live-2EA44F?style=flat-square&logoColor=white) ![license](https://img.shields.io/badge/license-proprietary-lightgrey?style=flat-square&logoColor=white)

[English](#english) · [فارسی](#فارسی)

</div>

---

<div align="center">

### [▶ Live demo · نسخهٔ نمایشی آنلاین](https://babak021.github.io/webva-restaurant/)
[Download latest · دریافت آخرین نسخه](https://github.com/babak021/webva-restaurant/releases/latest) · [Report a bug · گزارش باگ](https://github.com/babak021/webva-restaurant/issues)

<img src="screenshots/app/dashboard.png" alt="RestaurantOS" width="90%">

</div>

---

## English

### Overview
RestaurantOS brings the whole daily restaurant workflow into one desktop app: tables and orders, POS and shifts, invoices, menu, inventory, reports and accounting. The Windows build is packaged with Electron; operational data lives in a **local SQLite database**. The UI is Persian and right-to-left.

### Features
- **POS & tables:** order entry, split payment methods, receipt printing, shift management.
- **Invoices:** void with a recorded reason; amend a settled invoice with a financial reversal and a corrective invoice.
- **Orders & kitchen:** item status tracking; managers can remove a delivered item from an open invoice.
- **Menu & inventory:** items, raw materials, stock movement, reports.
- **Management:** customers, loyalty club, reservations, users and permissions.
- **Accounting:** documents, ledger, financial reports.
- **QR table menu:** customer-facing menu and mobile ordering tools.
- **Modular:** modules can be switched on or off, and every role only sees its own screens.

### Screenshots
| Dashboard | POS |
|---|---|
| ![Dashboard](screenshots/app/dashboard.png) | ![POS](screenshots/app/pos.png) |
| **Orders** | **Tables** |
| ![Orders](screenshots/app/orders.png) | ![Tables](screenshots/app/tables.png) |
| **Menu** | **Inventory** |
| ![Menu](screenshots/app/menu.png) | ![Inventory](screenshots/app/inventory.png) |
| **Accounting** | **Financial report** |
| ![Accounting](screenshots/app/accounting.png) | ![Reports](screenshots/app/reports.png) |

Screenshots come from the real app running on sample data.

### Architecture
```mermaid
flowchart LR
  U[Staff] --> E[Electron shell]
  E --> UI[RTL web UI]
  UI -->|local HTTPS| API[Express API]
  API --> DB[(SQLite)]
  API --> M[POS / Orders / Inventory / Accounting / CRM / Reservations]
  Q[Customer phone] -->|QR menu| API
```

| Path | Purpose |
|---|---|
| `app/` | application, local server, UI and API |
| `tests/` | automated tests |
| `docs/` | technical documentation |
| `installer/` | Windows installer config |
| `tools/` | maintenance tools and license signing |

### Quick start
Requires Node.js and npm.
```bash
npm ci
npm start          # run the app
npm test           # run the tests
npm run demo       # demo server with sample data on http://127.0.0.1:8801
npm run dist       # build the Windows x64 installer (on Windows) → dist/
```
CI runs the tests on every change and keeps the Windows installer as an artifact.

### Security & data
- The operational database is local. Take a backup before real use.
- Never commit private license keys, database files or confidential settings. The public license key embedded in the app is not secret.
- Vulnerabilities: see [SECURITY.md](SECURITY.md).

### Contributing
See [CONTRIBUTING.md](CONTRIBUTING.md). Run `npm test` before opening a pull request.

### License
Proprietary, source published for reference. See [LICENSE](LICENSE). © WEBVA · [webva.ir](https://webva.ir)

---

## فارسی

<div dir="rtl">

### معرفی
رستوران‌یار جریان روزانهٔ رستوران را در یک برنامهٔ دسکتاپ جمع می‌کند: میزها و سفارش‌ها، صندوق و شیفت، فاکتور، منو، انبار، گزارش‌ها و حسابداری. نسخهٔ ویندوز با Electron ساخته می‌شود و داده‌ها در **پایگاه داده محلی SQLite** نگهداری می‌شوند. رابط کاربری فارسی و راست‌چین است.

### امکانات
- **صندوق و میزها:** ثبت سفارش، تسویه با چند روش پرداخت، چاپ رسید و مدیریت شیفت.
- **فاکتور:** ابطال فاکتور با ثبت دلیل؛ اصلاح فاکتور تسویه‌شده با برگشت مالی و ساخت فاکتور اصلاحی.
- **سفارش و آشپزخانه:** پیگیری وضعیت آیتم‌ها؛ مدیر می‌تواند آیتم تحویل‌شده را از فاکتور باز حذف کند.
- **منو و انبار:** کالا، مواد اولیه، گردش موجودی و گزارش‌ها.
- **مدیریت:** مشتریان، باشگاه وفاداری، رزرو، کاربران و سطح دسترسی.
- **حسابداری:** اسناد، دفتر و گزارش‌های مالی.
- **منوی QR:** نمایش منو و ابزار سفارش‌گیری همراه.
- **ماژولار:** ماژول‌ها قابل فعال/غیرفعال‌اند و هر نقش فقط بخش‌های خودش را می‌بیند.

### ساختار
| مسیر | محتوا |
|---|---|
| `app/` | برنامه، سرور محلی، رابط کاربری و API |
| `tests/` | آزمون‌های خودکار |
| `docs/` | مستندات فنی |
| `installer/` | تنظیمات نصاب ویندوز |
| `tools/` | ابزارهای نگهداری و امضای لایسنس |

### راه‌اندازی سریع
نیازمندی: Node.js و npm.
```bash
npm ci
npm start          # اجرای برنامه
npm test           # اجرای تست‌ها
npm run demo       # سرور دمو با داده نمونه روی http://127.0.0.1:8801
npm run dist       # ساخت نصاب ویندوز x64 (روی ویندوز) ← dist/
```
CI در هر تغییر تست‌ها را اجرا می‌کند و نصاب ویندوز را به‌عنوان Artifact نگه می‌دارد.

### امنیت و داده‌ها
- پایگاه عملیاتی محلی است. پیش از استفاده واقعی پشتیبان بگیرید.
- کلید خصوصی لایسنس، فایل پایگاه داده و تنظیمات محرمانه را commit نکنید. کلید عمومی لایسنس داخل برنامه محرمانه نیست.
- گزارش آسیب‌پذیری: [SECURITY.md](SECURITY.md).

### مشارکت
[CONTRIBUTING.md](CONTRIBUTING.md) را ببینید. پیش از Pull Request دستور `npm test` را اجرا کنید.

### مجوز
نرم‌افزار تجاری؛ سورس برای مرجع منتشر شده است. [LICENSE](LICENSE) را ببینید. © وب‌وا (WEBVA) · [webva.ir](https://webva.ir)

</div>
