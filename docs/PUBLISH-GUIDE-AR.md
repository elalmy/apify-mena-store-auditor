# دليل نشر Actor `MENA E-Commerce SEO, Tracking & AI Auditor` على Apify Store

هذا الدليل يشرح خطوة بخطوة كيفية رفع المشروع على GitHub، ربطه وبنائه على Apify Console، اختباره، تحسين **Actor Quality Score**، ثم نشره على **Apify Store** (مجاني بنظام Pay per usage في الإصدار v1.0).

---

## 1. رفع المشروع على GitHub

1. أنشئ مستودعًا جديدًا (Public أو Private — يُفضّل **Public** للشفافية وزيادة الثقة) على حسابك:
   - الاسم: `apify-mena-store-auditor`
   - الرابط المتوقع: `https://github.com/elalmy/apify-mena-store-auditor`
   - لا تُنشئ `README` أو `.gitignore` من GitHub لأنها موجودة بالفعل محليًا.

2. من PowerShell داخل مجلد المشروع:
   ```powershell
   cd C:\Users\HP\.gemini\antigravity\scratch\apify-mena-store-auditor
   git init
   git branch -M main
   git add .
   git status
   ```
   > **ملاحظة مهمة:** تأكد أن ملف `package-lock.json` مضاف ضمن الـ commit (لأن `.actor/Dockerfile` يستخدم `npm ci --omit=dev --omit=optional`)، وأن مجلد `node_modules/` غير مضاف (متجاهَل تلقائيًا في `.gitignore`).

3. اعمل Commit وارفع الكود:
   ```powershell
   git commit -m "feat: initial v1.0 MENA E-Commerce SEO, Tracking & AI Auditor"
   git remote add origin https://github.com/elalmy/apify-mena-store-auditor.git
   git push -u origin main
   ```

---

## 2. إنشاء الـ Actor وربطه بـ GitHub في Apify Console

1. افتح [Apify Console](https://console.apify.com/) وسجّل الدخول (أو أنشئ حسابًا بنفس الاسم `elalmy` إن أردت تطابق الروابط).
2. من القائمة الجانبية اختر **Actors** -> **Develop new** -> **Link Git repository**.
3. اختر المستودع `elalmy/apify-mena-store-auditor` والفرع `main`.
4. سيتعرف Apify تلقائيًا على `.actor/actor.json` و `.actor/Dockerfile` وكافة الـ Schemas (`input_schema.json`, `output_schema.json`, `dataset_schema.json`).
5. افتح تبويب **Source** وتأكد أن:
   - **Version:** `1.0`
   - **Build tag:** `latest`
   - **Default memory:** `256 MB` (أو `128 MB` للحد الأدنى — يكفي تمامًا لأنه HTTP-only).
6. اضغط **Build** وانتظر حتى تظهر حالة **Succeeded**.

> **ملاحظة حول `npm ci`:** تم توليد `package-lock.json` محليًا بـ lockfileVersion 3، وهو متوافق مع `apify/actor-node:22`. إذا ظهر أي تحذير توافق أثناء أول Build على Apify، يمكنك تحديث الـ lockfile أو اختبار الـ Build مباشرة بعد التحديث.

---

## 3. تشغيل تجربة اختبارية (Test Run)

قبل النشر على المتجر، شغّل الـ Actor مرة واحدة على الأقل:
1. افتح تبويب **Input** — ستجد الرابط الافتراضي `https://ahmed-abdelhamed.com/` جاهزًا بالفعل (ويمكنك إضافة 2–3 روابط متاجر عامة أخرى للتجربة).
2. اضغط **Save & Start**.
3. بعد الانتهاء راجع:
   - تبويب **Output**: تأكد أن العروض الثلاثة (`Overview`، `AI & Crawl Readiness`، `Tracking & Pixels`) تظهر بأعمدة نظيفة.
   - تبويب **Storage -> Key-value store -> OUTPUT**: تأكد أن ملخص التشغيل (المتوسطات، `statusCounts`، `platformCounts`، `topIssuesAcrossRun`) سليم.
   - تبويب **Log**: تأكد من عدم وجود أخطاء أو تحذيرات غير متوقعة.

---

## 4. رفع الـ Actor Quality Score قبل النشر

من صفحة الـ Actor افتح تبويب **Publication** (أو **Settings**) وتحقق من النقاط التالية:
1. **الأيقونة:** ارفع الصورة `store-assets/icon-256.png` (`256×256` PNG، كحلي داكن وذهبي).
2. **العنوان (Title):** `MENA E-Commerce SEO, Tracking & AI Auditor`
3. **الوصف القصير (SEO description):** مأخوذ من `.actor/actor.json` (`<= 200` حرفًا).
4. **الفئات (Categories):** اختر `SEO_TOOLS` و `ECOMMERCE` (و `DEVELOPER_TOOLS` أو `AI` كفئة إضافية إذا سمح Apify).
5. **README:** يظهر تلقائيًا من `README.md` مع جدول الحقول، جدول التقييم الشفاف، مثال Input/Output، وملاحظة GTM الصريحة.
6. **Input / Output / Dataset Schemas:** جميعها مضبوطة داخل `.actor/` مما يعزز التقييم ويجعل الـ Actor جاهزًا تلقائيًا للعمل مع **Apify MCP Server**.
7. **التسعير (Pricing):** اختر **Pay per usage** (مجاني بدون رسوم إضافية على المستخدم — يدفع فقط تكلفة التشغيل على Apify).
8. فعّل **Make public** ثم اضغط **Publish to Apify Store**.

---

## 5. كيفية تفعيل `Pay per Event` (PPE) لاحقًا (اختياري)

الإصدار `v1.0` لا يستدعي `Actor.charge()` إطلاقًا. إذا أردت لاحقًا تفعيل ربح لكل رابط يتم فحصه:
1. من تبويب **Publication -> Monetization** في Apify Console، أنشئ حدثًا (Event) مثل:
   - Event name: `url-audited`
   - السعر المناسب (مثلًا `$0.002` أو `$0.005` لكل رابط ناجح).
2. في `src/main.js` بعد `await Actor.pushData(record);` مباشرةً (وعند `record.auditStatus === 'ok'` فقط حتى لا تحاسب المستخدم على الروابط المحجوبة أو غير الصالحة):
   ```js
   if (record.auditStatus === 'ok') {
     await Actor.charge({ eventName: 'url-audited', count: 1 });
   }
   ```
3. اختبر التشغيل، ثم ارفع الإصدار إلى `1.1` في `.actor/actor.json` و `package.json` و `CHANGELOG.md`، وأعد البناء.

---

## 6. استخدام قالب n8n الجاهز

المشروع يحتوي على ملف `examples/n8n-weekly-store-audit.json` بدون أي مفاتيح أو كلمات سر:
1. في n8n افتح **Workflows -> Import from File** واختر `examples/n8n-weekly-store-audit.json`.
2. أنشئ Credential من نوع **HTTP Header Auth**:
   - **Name:** `Authorization`
   - **Value:** `Bearer YOUR_APIFY_TOKEN` (احصل على التوكن من Apify Console -> Settings -> API & Integrations).
3. اربط الـ Credential بعقدة **Run Apify MENA Store Auditor**.
   - إذا كان اسم المستخدم الخاص بك على Apify مختلفًا عن `elalmy`، عدّل رابط الـ API إلى:
     `https://api.apify.com/v2/acts/YOUR_USERNAME~mena-store-seo-ai-auditor/run-sync-get-dataset-items`
4. عدّل قائمة الروابط في عقدة **Configure Stores & Threshold** والحد الأدنى للدرجة (`minScoreThreshold`).
5. استبدل عقدة **Send Alert Webhook (Placeholder)** بـ Slack أو Telegram أو Email وفعّلها، ثم فعّل الـ Workflow.

---

## 7. إضافة الرابط في `sameAs` على موقعك (اختياري بعد النشر)

بعد حصولك على الرابط النهائي للـ Actor على Apify Store (مثلًا `https://apify.com/elalmy/mena-store-seo-ai-auditor`):
- يمكنك إضافته يدويًا إلى مصفوفة `sameAs` داخل JSON-LD (`Person` / `Organization`) أو صفحة الأدوات/المشاريع على موقعك `https://ahmed-abdelhamed.com/` لتعزيز الربط الدلالي (Entity linking) وذكره أيضًا في `llms.txt` إذا كنت تستخدمه.
