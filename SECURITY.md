# Security Policy · سیاست امنیتی

## English

**RestaurantOS** takes security seriously.

### Supported versions
Only the latest release and the default branch receive security fixes.

### Reporting a vulnerability
Use **[Report a vulnerability](https://github.com/babak021/webva-restaurant/security/advisories/new)** (private advisory). Do not open a public issue.

Please include: affected version, reproduction steps, impact, and a suggested fix if you have one.

| Step | Target |
|---|---|
| Acknowledgement | within 72 hours |
| Initial assessment | within 7 days |
| Fix or mitigation | as soon as possible, based on severity |

Please allow a reasonable time to fix the issue before public disclosure. Do not access, modify or delete data that is not yours, and do not run denial-of-service tests.

### Hardening in this repository
- Secret scanning and push protection are enabled where the plan allows.
- Dependabot alerts and security updates are enabled; dependencies are updated weekly.
- Force-push and deletion of the default branch are blocked.
- Real secrets (`.env`, keys, database files) must never be committed. Use `.env.example` for placeholders.

---

## فارسی

**رستوران‌یار** امنیت را جدی می‌گیرد.

### نسخه‌های پشتیبانی‌شده
فقط آخرین انتشار و شاخهٔ پیش‌فرض اصلاحیهٔ امنیتی می‌گیرند.

### گزارش آسیب‌پذیری
از **[گزارش آسیب‌پذیری](https://github.com/babak021/webva-restaurant/security/advisories/new)** (گزارش خصوصی) استفاده کنید. Issue عمومی باز نکنید.

لطفاً نسخهٔ درگیر، مراحل بازتولید، اثر مشکل و در صورت وجود پیشنهاد اصلاح را بنویسید.

| مرحله | زمان |
|---|---|
| تأیید دریافت | حداکثر ۷۲ ساعت |
| بررسی اولیه | حداکثر ۷ روز |
| رفع یا کاهش اثر | در اسرع وقت، بر اساس شدت |

پیش از افشای عمومی، زمان معقولی برای رفع مشکل بدهید. به داده‌های دیگران دسترسی نگیرید، آن‌ها را تغییر یا حذف نکنید و تست ازکارانداختن سرویس (DoS) انجام ندهید.

### سخت‌سازی این مخزن
- اسکن راز (Secret scanning) و Push protection تا جایی که طرح اجازه دهد فعال است.
- هشدار و به‌روزرسانی امنیتی Dependabot فعال است و وابستگی‌ها هفتگی به‌روز می‌شوند.
- Force-push و حذف شاخهٔ پیش‌فرض مسدود است.
- رازهای واقعی (`.env`، کلیدها، فایل پایگاه داده) را هرگز commit نکنید؛ برای نمونه از `.env.example` استفاده کنید.
