# รายงานทดสอบทั้งระบบ รอบ 25 (Antigravity G21)

> **วันที่ทดสอบ:** 5 ธ.ค. 2569 · **ผู้ทำ:** Antigravity (`antigravity/g21-audit` · ฐาน = `main` หลัง PR 318)
> **สภาพแวดล้อม:** หลังบ้านจำลองในเครื่องเท่านั้น (`http://127.0.0.1:5274` / `5275`) · **ไม่ได้เปิด เรียก หรือล็อกอินระบบจริง** · **ไม่ได้ตรวจเรื่องความปลอดภัยตามคำสั่ง**
> **สถานะปัจจุบัน:** **ส่งส่วน A แล้ว** (อยู่ระหว่างดำเนินการส่วน B–F)
> **สรุปบั๊ก (ส่วน A):** **ระดับ 1: 0 ข้อ** · **ระดับ 2: 0 ข้อ** · **ระดับ 3: 0 ข้อ** · **สคริปต์ล้าสมัย: 2 ตัว**

---

## 0. ผลตรวจว่าไม่ได้แตะระบบจริง

- **ตรวจ `app/dist/` หลัง build ชี้ `http://127.0.0.1:5274` และ `http://127.0.0.1:5275`:**
  - `assertSafeDist('app/dist', '5274', '5275')` ยืนยัน: `{"hasSupabaseLocal":true,"hasFilesLocal":true,"scannedFiles":32}`
- **ตัวตรวจจับเครือข่าย CDP (`Network.requestWillBeSent` ใน `qa-suite` และ `openChrome`):**
  - ทุกรอบของ `qa-suite` (`sim` seed `101`/`202`/`303`, `confirmation`, `ui`, `selftest`) รายงาน **`คำขอออกนอกเครื่อง: 0`**
  - ตรวจหน้าบอร์ด (`43` requests) และ `/confirmation` (`2` requests): `externalAttempts = 0` · ภาพหลักฐาน: [network-local-only.png](file:///C:/Users/PC/Desktop/รีเสิร์ทข้อมูล/pp142-g21/docs/qa/img/r25-ag/network-local-only.png)

---

## 1. ส่วน A — ผลรันชุดทดสอบอัตโนมัติที่มีอยู่

### 1.1 ตารางผลการรันทั้งหมด

| คำสั่ง / ชุดทดสอบ | วิธีรัน | ผล | การจำแนก | รายละเอียด |
|---|---|---|---|---|
| `npm.cmd --prefix app run lint` | ไม่ตั้ง `VITE_*` | ✅ ผ่าน | ผ่าน | `0 warnings · 0 errors` (246 ไฟล์ · 116 rules) |
| `npm.cmd --prefix app test` | ไม่ตั้ง `VITE_*` | ✅ ผ่าน | ผ่าน | Vitest `75 ไฟล์ · 819/819` + `node --test` `270/270` |
| `npm.cmd --prefix supabase\tests test` | ไม่ตั้ง `VITE_*` | ✅ ผ่าน | ผ่าน | `ผ่าน 106 · ไม่ผ่าน 0 · งานค้าง 0 · บัญชีทดสอบเปิดค้าง 0` |
| `npm.cmd --prefix workers\files test` | ไม่ตั้ง `VITE_*` | ✅ ผ่าน | ผ่าน | `28/28` |
| `qa-suite --only sim --seed 101 --days 20` | พอร์ต `5274/5275` (`--skip-build`) | ✅ ผ่าน | ผ่าน | `1/1` · `427 actions · 41 jobs · 19 done · คำขอออกนอกเครื่อง 0` |
| `qa-suite --only sim --seed 202 --days 20` | พอร์ต `5274/5275` (`--skip-build`) | ✅ ผ่าน | ผ่าน | `1/1` · `438 actions · 41 jobs · 19 done · คำขอออกนอกเครื่อง 0` |
| `qa-suite --only sim --seed 303 --days 20` | พอร์ต `5274/5275` (`--skip-build`) | ✅ ผ่าน | ผ่าน | `1/1` · `455 actions · 41 jobs · 19 done · คำขอออกนอกเครื่อง 0` |
| `qa-suite --full --only confirmation` | พอร์ต `5274/5275` (`--skip-build`) | ✅ ผ่าน | ผ่าน | `1/1` · `43 products · 203 fields · คำขอออกนอกเครื่อง 0` |
| `qa-suite --full --only ui` | พอร์ต `5274/5275` (`--skip-build`) | ✅ ผ่าน | ผ่าน | `1/1` · `340 screens · คำขอออกนอกเครื่อง 0` |
| `qa-suite --only selftest` | พอร์ต `5274/5275` (`--skip-build`) | ✅ ผ่าน | ผ่าน | `1/1` · ข้อตรวจข้อมูลจับของผิดได้ `11/11` · คำขอออกนอกเครื่อง 0 |
| `prove.mjs --only <id>` (10 ตัว ไม่รวม security) | พอร์ต `5274/5275` (`old-PR244/245` พอร์ต `5244/5245`) | ⚠️ `9/10` | `1` สคริปต์ล้าสมัย | จับได้ `9/10` · ล้ม `outsource-from-materials-off` (ดูหัวข้อ 1.3) |
| `node --test tools/qa-r14/server.test.mjs` | พอร์ต `5274/5275` (ไม่ตั้ง `QA_MATERIALS_CHECK`) | ✅ ผ่าน | ผ่าน | `1/1` (หมายเหตุ: หากรันโดยตั้ง `QA_MATERIALS_CHECK=1` จะล้มที่บรรทัด 167 เพราะ `accept_job` ไม่ปล่อยเข้าไลน์อัตโนมัติ) |
| `tools/qa-r14/qa-form-tabs.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | `5/5` |
| `tools/qa-r14/qa-materials.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | `19/19` |
| `tools/qa-r14/qa-material-stock.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | `13/13` |
| `tools/qa-r14/qa-mobile.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | `12/12` |
| `tools/qa-r14/qa-outsource-manager-vendor.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | ผ่านครบทุกขั้น |
| `tools/qa-r14/qa-part-a.mjs` | พอร์ต `5274/5275` (ไม่ตั้ง `QA_MATERIALS_CHECK`) | ✅ ผ่าน | ผ่าน | ผ่านครบ (`A1.1`–`A8.1` · หากรันโดยตั้ง `QA_MATERIALS_CHECK=1` จะค้างที่ `รอเช็ควัตถุดิบ`) |
| `tools/qa-r14/qa-part-b.mjs` | พอร์ต `5274/5275` (ไม่ตั้ง `QA_MATERIALS_CHECK`) | ✅ ผ่าน | ผ่าน | ผ่านครบ (`B1`–`B5` · 198 จอ) |
| `tools/qa-r14/qa-part-c.mjs` | พอร์ต `5274/5275` (ไม่ตั้ง `QA_MATERIALS_CHECK`) | ✅ ผ่าน | ผ่าน | ผ่านครบ (`C1`–`C5`) |
| `tools/qa-r14/qa-qa2-followup.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | `3/3` |
| `tools/qa-r14/qa-qc-note.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | `6/6` |
| `tools/qa-r14/qa-reorder.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | `11/11` |
| `tools/qa-r14/qa-round-size.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | `6/6` |
| `tools/qa-r14/qa-service.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | ผ่านครบทุกขั้น |
| `tools/qa-r14/qa-sharp-images.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | `7/7` |
| `tools/qa-r14/qa-signature.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | `13/13` |
| `tools/qa-r14/qa-signature-dup.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | `4/4` |
| `tools/qa-r14/qa-signature-steady.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | ผ่านครบ |
| `tools/qa-r14/qa-stock.mjs` | พอร์ต `5274/5275` | ❌ ไม่ผ่าน | **สคริปต์ล้าสมัย** | `14/15` · ล้มเฉพาะขั้น `staff-and-qc-cannot-open` (ดูหัวข้อ 1.3) |
| `tools/qa-r14/qa-stock2.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | `9/9` |
| `tools/qa-r14/qa-stock3.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | `11/11` |
| `tools/qa-r14/e2e-photos.mjs` | พอร์ต `5274/5275` (ไม่ตั้ง `QA_MATERIALS_CHECK`) | ✅ ผ่าน | ผ่าน | `20/20` |
| `tools/qa-r14/boot-recovery.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | ผ่าน |
| `tools/qa-r14/confirmation-all.mjs` | พอร์ต `5274/5275` | ✅ ผ่าน | ผ่าน | ครบทุกสินค้า (`missing: []`, `bad: []`, `over: []`) |

### 1.2 รายการที่ข้ามตามกติกาความปลอดภัย (ห้ามตรวจ)
- `tools/qa-suite/run.mjs --only security` (`parts/security.mjs`, `checks/rpc-policy.mjs`)
- `tools/qa-suite/prove.mjs` เฉพาะ 3 mutation ด้านสิทธิ์/RLS: `gate-release-staff`, `station-check-off`, `rls-open-jobs`

### 1.3 สคริปต์ล้าสมัย (ไม่ใช่บั๊กของระบบ)

| สคริปต์ | จุดที่ล้าสมัย | เหตุผล |
|---|---|---|
| `tools/qa-suite/checks/mutations.mjs` (`outsource-from-materials-off` บรรทัด 36) | หาข้อความ `if j.phase = 'materials' then` ใน `public.send_out` | หลัง PR 314/316 (`supabase/migrations/20261231120000_outsource_manager_vendor.sql`) ย้ายตรรกะส่งออกจาก `materials` ไปอยู่ใน `private.send_out_core` ทำให้ `prove.mjs --only outsource-from-materials-off` แก้ฟังก์ชันไม่เจอ |
| `tools/qa-r14/qa-stock.mjs` (บรรทัด 213–215 `staff-and-qc-cannot-open`) | คาดหวังให้บทบาท `qc` เปิด `#/stock` แล้วขึ้น `"บทบาทของคุณเปิดหน้านี้ไม่ได้"` | หลัง PR 318 เปิดสิทธิ์ให้ QC ดู/นับ/เบิก/คืนสต็อกได้แล้ว (`access.ts`, `StockPage.tsx`) คงเหลือเฉพาะ `staff` ที่เปิดไม่ได้ |
