# استقرار و به‌روزرسانی روی سرور

## معماری کار

```
کامپیوتر توسعه (D:\ATA-ERP-Rev01)          سرور 192.168.1.104
  ویرایش + تست + type-check                  E:\Apps\ATA-ERP-Rev01
            │                                          ▲
            └────── git push ──▶ GitHub ──── deploy.ps1 ┘
```

توسعه **همیشه** روی کامپیوتر توسعه انجام می‌شود. سرور فقط مقصد استقرار است و هیچ‌وقت مستقیماً روی آن کد ویرایش نمی‌شود. دلیلش: هر تغییر قبل از رسیدن به کاربران type-check و تست می‌شود، و برگشت با یک `git revert` انجام می‌شود.

---

## آماده‌سازی یک‌باره روی سرور

این مراحل فقط **یک بار** لازم است.

### ۱. نصب git (پرتابل — بدون Installer)

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$rel = Invoke-RestMethod "https://api.github.com/repos/git-for-windows/git/releases/latest"
$asset = $rel.assets | Where-Object { $_.name -like "MinGit-*-64-bit.zip" } | Select-Object -First 1
$zip = "$env:TEMP\mingit.zip"
Invoke-WebRequest $asset.browser_download_url -OutFile $zip -UseBasicParsing
Expand-Archive $zip -DestinationPath "E:\git" -Force
Remove-Item $zip -Force
& "E:\git\cmd\git.exe" --version
```

سپس به PATH کاربر اضافه کن:

```powershell
$p = [Environment]::GetEnvironmentVariable("Path","User")
if ($p -notlike "*E:\git\cmd*") {
    [Environment]::SetEnvironmentVariable("Path", $p.TrimEnd(';') + ";E:\git\cmd", "User")
}
$env:Path = "E:\git\cmd;" + $env:Path
git --version
```

### ۲. تبدیل فولدر برنامه به یک git clone

فولدر فعلی از ZIP ساخته شده و تاریخچه‌ی git ندارد. این کار آن را وصل می‌کند **بدون آنکه داده یا تنظیمات از بین برود**:

```powershell
Set-Location "E:\Apps\ATA-ERP-Rev01"

# Safety copy of the two files that must never be lost
Copy-Item ".env" "$env:TEMP\env-safety.txt" -ErrorAction SilentlyContinue
Copy-Item "database.json" "$env:TEMP\database-safety.json" -ErrorAction SilentlyContinue

git init
git remote add origin https://github.com/mtmoghadam90-eng/ATA-ERP-Rev01.git
git fetch origin
git reset --hard origin/main
git branch -M main
git branch --set-upstream-to=origin/main main

Write-Host "--- .env and database.json still present? ---" -ForegroundColor Cyan
Test-Path ".env"; Test-Path "database.json"
```

> `git reset --hard` فقط فایل‌های **تحت کنترل git** را بازنویسی می‌کند. `.env`، `database.json`، `node_modules` و `uploads` در `.gitignore` هستند و دست‌نخورده می‌مانند. کپی امن هم در `%TEMP%` گرفته شد.

### ۳. اجازه‌ی اجرای اسکریپت

```powershell
Unblock-File "E:\Apps\ATA-ERP-Rev01\scripts\deploy.ps1"
```

---

## به‌روزرسانی برنامه (از این به بعد)

هر بار که تغییری روی GitHub رفت، فقط این را روی سرور اجرا کن:

```powershell
powershell -ExecutionPolicy Bypass -File E:\Apps\ATA-ERP-Rev01\scripts\deploy.ps1
```

اسکریپت ۸ مرحله را انجام می‌دهد و در هر خطایی **متوقف می‌شود بدون اینکه برنامه‌ی در حال اجرا را بشکند**:

| مرحله | کار | در صورت خطا |
|---|---|---|
| ۱ | پشتیبان‌گیری از `database.json` قدیمی، اگر مانده باشد. **داده‌های SQL Server بکاپ نمی‌شوند** | — |
| ۲ | نگه‌داشتن build فعلی برای بازگشت | — |
| ۳ | `git fetch` + `reset --hard origin/main` | توقف |
| ۴ | `npm install` | build قبلی برگردانده می‌شود |
| ۵ | `prisma migrate deploy` | **استقرار انجام نمی‌شود** |
| ۶ | `prisma generate` | **استقرار انجام نمی‌شود** |
| ۷ | `npm run lint` (type-check) | **استقرار انجام نمی‌شود** |
| ۸ | `npm run test:rules` (چک قواعد، حدود ۲ ثانیه) | **استقرار انجام نمی‌شود** |
| ۹ | `npm run build` | **استقرار انجام نمی‌شود** |
| ۱۰ | ری‌استارت سرویس | توقف با پیام |
| ۱۱ | بررسی سلامت روی پورت ۳۰۰۰ | راهنمای عیب‌یابی |

نکته‌ی کلیدی: تا وقتی type-check و چک قواعد و build سبز نشوند، سرویس **ری‌استارت نمی‌شود** — پس یک کامیت خراب نمی‌تواند برنامه را از کار بیندازد.

**کد خروج همان شماره‌ی مرحله‌ای است که متوقف شده** — مرحله‌ی ۹ با `9` بیرون می‌آید و `0` یعنی استقرار سالم تمام شد. پس `%ERRORLEVEL%` می‌گوید کجا ایستاد و پیام کنارش می‌گوید چرا. پیش از این دو تا از آن‌ها یکی بودند: هم شکست build و هم «پورت دست چیزی است که مال ما نیست» با `7` بیرون می‌آمدند، در حالی که پاسخ این دو کاملاً فرق دارد — یکی یک کامیت می‌خواهد و دیگری پیدا کردن یک پروسه روی سروری که با IIS و SQL Server و Report Server مشترک است.

### مرحله‌ی ۸ — چک قواعد

`npm run lint` فقط ایمپورت گم‌شده و متغیر بی‌استفاده را می‌بیند. یک hook زیر یک `return` زودهنگام، یک route که بعد از route شناسه ثبت شده و آن را می‌بلعد، یک migration با `GO` خالی، دو نسخه از یک قاعده که از هم جدا افتاده‌اند — همه‌ی این‌ها بی‌عیب type-check و build می‌شوند و هر کدام از آن‌ها قبلاً به همین سرور رسیده است. این suite نه دیتابیس می‌خواهد نه مرورگر، پس تنها چیزی است که می‌تواند بین یک کامیت و این سرور بایستد.

یک بار از اسکریپت برداشته شد و دلیلش هیچ‌وقت خود ایده نبود: این مخزن `.gitattributes` ندارد و Git for Windows فایل‌ها را با CRLF چک‌اوت می‌کند، پس پنج چک — آن‌هایی که الگویشان از یک خط رد می‌شود — روی درختی شکست می‌خوردند که کاراکتر‌به‌کاراکتر همان کامیتی بود که روی کامپیوتر توسعه سبز شده بود. حالا suite شکستن خط را همان‌جا که فایل را می‌خواند یکسان می‌کند، پس این سرور و آن کامپیوتر یک جواب می‌دهند. اگر این مرحله دوباره شکست خورد، دارد یک ایراد واقعی را نام می‌برد — همان چیزی را که چاپ کرده بخوانید.

### اگر سرور به GitHub وصل نشود

مرحله‌ی ۳ حالا کد خروج `git` را بررسی می‌کند و اگر `git fetch` شکست بخورد **متوقف می‌شود**:

```
[3] Fetching the latest code
fatal: unable to access 'https://github.com/...': Could not connect to server
    FAILED - git fetch failed - this server could not reach GitHub. NOTHING was deployed.
      The code on this server is unchanged (still 329cd02).
      Check the network/proxy, then run this script again.
```

پیش از این چنین نبود: `$ErrorActionPreference = "Stop"` روی دستورات native مثل `git` اثر ندارد، پس `git fetch` بی‌سروصدا شکست می‌خورد، خط بعدی روی `origin/main` **محلیِ کهنه** ری‌ست می‌کرد و اسکریپت `OK - already up to date` می‌نوشت. نتیجه: چهار نسخه روی سرور نرفت و به‌جای «مستقر نشده»، به‌عنوان «کار نمی‌کند» گزارش شد.

اگر این پیام را دیدید، هیچ چیزی روی سرور عوض نشده. برای بررسی نسخه‌ی فعلی:

```powershell
cd E:\Apps\ATA-ERP-Rev01
git log -1 --oneline
git ls-remote origin HEAD    # آخرین کامیت روی GitHub
```

### چرا معمولاً سریع است، و `-Full`

اسکریپت فهرست فایل‌هایی را که از **آخرین استقرار موفق** عوض شده‌اند می‌خواند (کامیتش در `dist\.deployed-commit` نوشته می‌شود، فقط بعد از اینکه build موفق شد):

- `npm install` فقط وقتی اجرا می‌شود که `package.json` یا `package-lock.json` عوض شده باشد (یا `node_modules` نباشد)؛
- `prisma generate` فقط بعد از نصب، یا وقتی `prisma/schema.prisma` عوض شده باشد؛
- type-check افزایشی است و فقط فایل‌های تغییرکرده را دوباره بررسی می‌کند؛
- migration، rule checks و build **همیشه** اجرا می‌شوند.

اگر استقراری وسط راه شکست بخورد، نشانه‌ی قبلی سر جایش می‌ماند و دفعه‌ی بعد همان مراحل دوباره اجرا می‌شوند. برای اجرای کامل همه‌چیز (مثلاً وقتی به cache شک داری):

```powershell
powershell -ExecutionPolicy Bypass -File E:\Apps\ATA-ERP-Rev01\scripts\deploy.ps1 -Full
```

### خروجی موفق

```
[8] Health check
    OK - application is responding on port 3000

DEPLOY SUCCEEDED
```

---

## بازنشانی رمز مدیر در صورت استفاده از رمز اولیه

اگر حساب مدیر سیستم هنوز با رمز اولیه استفاده می‌شود، از ترمینال خود سرور پس از دریافت سورس جدید و در پوشهٔ ERP این دستور را با نام کاربری مدیر اجرا کنید. رمز جدید و تکرار آن در ترمینال مخفی می‌ماند.

```powershell
npm run user:reset-password -- USERNAME
```

این دستور از اتصال SQL Server موجود در `.env` استفاده می‌کند و نشست‌ها و توکن‌های صادرشده برای آن حساب یا توسط آن را باطل می‌کند. در نصب تازه، برای اجرای `npm run seed:db` رمز اختصاصی اولین مدیر را برای همان اجرا از طریق `ERP_INITIAL_ADMIN_PASSWORD` تعیین کنید. سایر حساب‌های اولیه پس از تعیین رمز اختصاصی در «مدیریت کاربران» قابل ورودند.

## بازگشت به نسخه‌ی قبل

اگر تغییری مشکل داشت:

```powershell
Set-Location "E:\Apps\ATA-ERP-Rev01"
git log --oneline -5          # پیدا کردن کامیت سالم
git reset --hard <commit-id>
& "E:\nodejs\npm.cmd" run build
Restart-ScheduledTask -TaskName "ATA-ERP"
```

یا بهتر: روی کامپیوتر توسعه `git revert` بزن، push کن، و دوباره `deploy.ps1` را اجرا کن — تا تاریخچه تمیز بماند.

## دیدن و ویرایش مستقیم داده‌ها

داده‌های کسب‌وکار در **SQL Server** هستند، نه در فایل. ابزارش SSMS است که روی همین
سرور نصب است.

### پیدا کردن دیتابیس درست

نام سرور و دیتابیس را از روی حدس برندارید — مرجعش `DATABASE_URL` در `.env` خود
سرور است. این دستور آدرس و نام دیتابیس و کاربر را نشان می‌دهد **بدون اینکه رمز را
چاپ کند**:

```powershell
$line = (Select-String -Path 'E:\Apps\ATA-ERP-Rev01\.env' -Pattern '^DATABASE_URL').Line
[regex]::Matches($line, 'sqlserver://[^;]+|database=[^;]+|user=[^;]+') | ForEach-Object { $_.Value }
```

اگر دیتابیس در Object Explorer دیده نمی‌شود، معمولاً یکی از این سه است — و این
کوئری هر سه را روشن می‌کند:

```sql
SELECT @@SERVERNAME AS instance, SERVERPROPERTY('InstanceName') AS named_instance;
SELECT name, state_desc FROM sys.databases ORDER BY name;
```

۱. **instance دیگری است.** یک سرور می‌تواند چند instance داشته باشد؛ برنامه ممکن
است به `192.168.1.104\SQLEXPRESS` وصل باشد در حالی که SSMS به instance پیش‌فرض
وصل شده. آنچه `DATABASE_URL` می‌گوید درست است.
۲. **نامش چیز دیگری است.** `ata_erp` فقط نمونه‌ی داخل `.env.example` است.
۳. **کاربر شما آن را نمی‌بیند.** Object Explorer فقط دیتابیس‌هایی را نشان می‌دهد که
لاگین جاری اجازه‌اش را دارد. با Windows Authentication به‌عنوان ادمین وصل شوید.

### قبل از هر تغییر دستی، بکاپ بگیرید

```powershell
powershell -ExecutionPolicy Bypass -File E:\Apps\ATA-ERP-Rev01\scripts\backup-db.ps1 -Tag manual
```

(جزئیاتش در بخش «بکاپ دیتابیس» پایین‌تر.)

## بکاپ دیتابیس

فایل‌های `ata_erp` و `ata_erp_reporting` روی **C:** هستند
(`C:\Program Files\Microsoft SQL Server\...\DATA`) و بکاپ شبانه‌ی ویندوز فقط
**D: و E:** را برمی‌دارد — پس بدون کار زیر، داده‌های برنامه در هیچ بکاپی نیستند.
کپی کردن فایل `.mdf` هم جواب نیست: فایلی که SQL Server در حال استفاده از آن است با
کپی معمولی قابل بازگردانی نیست.

`scripts\backup-db.ps1` از خود SQL Server یک بکاپ استاندارد (`.bak`) روی
`E:\Backups\ATA-ERP` می‌گیرد، **همان لحظه آن را دوباره می‌خواند**
(`RESTORE VERIFYONLY`) تا مطمئن شود سالم است، و بکاپ ویندوز ساعت ۸ شب آن را همراه
بقیه‌ی E: به هارد بکاپ می‌برد. نام دیتابیس‌ها و سرور را از `.env` می‌خواند.

**یک بار، راه‌اندازی زمان‌بندی** (هر شب ساعت ۱۹:۳۰، نیم ساعت قبل از بکاپ ویندوز —
با همان حساب ادمینی که با آن SSMS را باز می‌کنید؛ رمز آن حساب را می‌پرسد):

```powershell
powershell -ExecutionPolicy Bypass -File E:\Apps\ATA-ERP-Rev01\scripts\backup-db.ps1 -Register
Start-ScheduledTask -TaskName ATA-ERP-DB-Backup     # یک بار همین حالا اجرا شود
Get-Content E:\Backups\ATA-ERP\last-backup.json    # نتیجه: "ok": true
```

- **قبل از هر نصب** هم `deploy.ps1` (مرحله‌ی ۱) همین اسکریپت را با برچسب `predeploy`
  اجرا می‌کند و اگر بکاپ نشود **نصب را ادامه نمی‌دهد** — چون migration لحظه‌ی
  پرخطر است و بکاپ شبانه ممکن است چند ساعت قدیمی باشد. `-SkipBackup` فقط وقتی
  که خودتان همین الان بکاپ گرفته‌اید.
- **نگهداری:** بکاپ‌های شبانه ۳۰ روز (هیچ‌وقت کمتر از ۷ تا)، بکاپ‌های قبل از نصب
  ۱۰ تای آخر. فایل قدیمی فقط **بعد از** اینکه فایل جدید سالم بودنش تأیید شد پاک
  می‌شود، پس چند شب خطا پشت سر هم هیچ‌وقت آخرین بکاپ سالم را پاک نمی‌کند.
- **گزارش:** `E:\Backups\ATA-ERP\backup.log` و `last-backup.json`. اگر `ok` در
  آن `false` بود، علتش در `backup.log` نوشته شده.

### تمرین بازگردانی (هر سه ماه یک بار)

بکاپی که هیچ‌وقت بازگردانی نشده فقط یک امید است. آخرین فایل را با **نام دیگری**
بازگردانی کنید — به دیتابیس اصلی دست نمی‌زند:

```sql
RESTORE FILELISTONLY FROM DISK = N'E:\Backups\ATA-ERP\ata_erp_nightly_<تاریخ>.bak';
-- نام‌های منطقی (LogicalName) را از خروجی بالا بردارید:
RESTORE DATABASE [ata_erp_restore_test]
  FROM DISK = N'E:\Backups\ATA-ERP\ata_erp_nightly_<تاریخ>.bak'
  WITH MOVE N'ata_erp'     TO N'E:\Backups\restore_test.mdf',
       MOVE N'ata_erp_log' TO N'E:\Backups\restore_test.ldf';
SELECT COUNT(*) FROM [ata_erp_restore_test].dbo.customers;   -- با برنامه مقایسه کنید
DROP DATABASE [ata_erp_restore_test];
```

### بازگرداندن واقعی

قبل از بازگرداندن، یک بکاپ از وضع فعلی بگیرید (`backup-db.ps1 -Tag manual`) تا اگر فایل اشتباهی انتخاب شد راه برگشت باشد. برنامه باید متوقف باشد، وگرنه اتصال باز آن مانع بازگردانی می‌شود:

```powershell
Stop-ScheduledTask -TaskName "ATA-ERP"
```

```sql
ALTER DATABASE [ata_erp] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
RESTORE DATABASE [ata_erp] FROM DISK = N'E:\Backups\ATA-ERP\ata_erp_nightly_<تاریخ>.bak' WITH REPLACE;
ALTER DATABASE [ata_erp] SET MULTI_USER;
```

```powershell
Start-ScheduledTask -TaskName "ATA-ERP"
```

### چه چیزی را دستی حذف نکنید

حذف مستقیم منطق برنامه را دور می‌زند. جاهایی که این واقعاً هزینه دارد:

| مورد | چرا |
|---|---|
| موجودی انبار | سطح موجودی و دفتر حرکات با هم نوشته می‌شوند؛ حذف یکی، آن دو را از هم جدا می‌کند |
| پیش‌فاکتور | وضعیت پروژه از خطوط آن محاسبه و **ذخیره** می‌شود و کهنه جا می‌ماند |
| شماره اسناد | از شماره‌های صادرشده شمرده می‌شوند؛ حذف یک سند شماره‌اش را دوباره قابل صدور می‌کند |
| رتبه ارزش مشتری | تا `POST /api/customers/recalculate-value` اجرا نشود به‌روز نمی‌شود |

پس تا جای ممکن از خود برنامه حذف کنید؛ حذف مستقیم برای موردی است که برنامه راهی
نمی‌دهد (مثلاً یک سطر یتیم). برای دیدن «چه اتفاقی افتاد» هم اول
**تنظیمات ← گزارش فعالیت‌ها** را ببینید: snapshot قبل و بعد هر تغییر آنجاست و
خواندنش بی‌خطر است.

---

## گردش کار روزمره

1. تو مشکل یا درخواستی را می‌گویی
2. من روی کامپیوتر توسعه تغییر می‌دهم، type-check و تست می‌کنم
3. کامیت و push می‌کنم و به تو می‌گویم
4. تو یک دستور `deploy.ps1` روی سرور می‌زنی
5. اسکریپت خودش سلامت برنامه را تأیید می‌کند

اگر خطایی دیدی، خروجی `deploy.ps1` را برایم بفرست — مرحله‌ای که شکسته را دقیق نشان می‌دهد.
