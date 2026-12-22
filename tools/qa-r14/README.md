# QA รอบ 14 — หลังบ้านจำลองในเครื่อง (PGlite + R2 Worker)

ชุดนี้รันระบบทั้งหมดบน `127.0.0.1` เท่านั้น ใช้ migration จริงของ `supabase/migrations/*.sql` บน PGlite และ Worker จริงใน `workers/files/src/index.js` กับที่เก็บไฟล์ในหน่วยความจำ ไม่แตะระบบจริง

## วิธีเตรียมและรัน

1. ติดตั้งแพ็กเกจ (ถ้ายังไม่ได้ติดตั้งใน worktree):
   ```powershell
   npm.cmd --prefix app ci
   npm.cmd --prefix supabase\tests ci
   ```
2. Build หน้าเว็บให้ชี้ที่เครื่องตัวเองเท่านั้น:
   ```powershell
   $env:VITE_SUPABASE_URL = 'http://127.0.0.1:5214'
   $env:VITE_SUPABASE_ANON_KEY = 'r14-local-anon-key'
   $env:VITE_FILES_URL = 'http://127.0.0.1:5215'
   npm.cmd --prefix app run build
   ```
3. รันเซิร์ฟเวอร์จำลอง:
   ```powershell
   node tools/qa-r14/server.mjs
   ```
   - หน้าเว็บและ API จำลอง: `http://127.0.0.1:5214`
   - หน้าสลับ 16 บัญชีจำลองใน 1 คลิก + ปุ่มล้างข้อมูล: `http://127.0.0.1:5214/__qa/switch`
   - ฟอร์มใบยืนยันการผลิต: `http://127.0.0.1:5214/confirmation`
   - R2 Worker จำลอง: `http://127.0.0.1:5215`
   - รหัสผ่านเริ่มต้นทุกบัญชีจำลอง (`.invalid`): `r14-local-pass`

## ล้างข้อมูลและทดสอบ

- ล้างฐานข้อมูล + ไฟล์ R2 กลับค่าเริ่มต้นด้วยคำสั่งเดียว:
  ```powershell
  Invoke-RestMethod -Method Post http://127.0.0.1:5214/__qa/reset
  ```
- งานตัวอย่างที่สถานีตัด (ดูหน้าจอพนักงาน / ภาษาพม่า) · ล้างข้อมูลเดิมก่อน:
  ```powershell
  node tools/qa-r14/seed-station.mjs
  ```
  หรือเปิดผ่าน Claude ด้วย `.claude/launch.json` ชื่อ `qa-local` (build แบบ loopback ก่อน)
- ทดสอบ Part 0 (หลังบ้าน PGlite + RLS + R2):
  ```powershell
  node --test tools/qa-r14/server.test.mjs
  ```
- รันชุดทดสอบเบราว์เซอร์อัตโนมัติ (ต้อง build ด้วย loopback env ก่อน):
  ```powershell
  node tools/qa-r14/qa-part-a.mjs
  node tools/qa-r14/qa-part-b.mjs
  node tools/qa-r14/qa-part-c.mjs
  node tools/qa-r14/boot-recovery.mjs
  node tools/qa-r14/qa-mobile.mjs
  ```
  - `qa-part-a` ทั้ง flow ทุกบทบาท (ใบยืนยัน → รับงาน → ฟิล์ม → แบ่ง/ส่งนอก → ตัวอย่าง → ม็อคอัพ → ทุกสถานี → เย็บ/จักร → เกินเวลาผลิต → QC) · `qa-part-b` ทุกหน้า × ทุกบทบาทที่ 375 / 412 / 768 / 1440 px + โหลด/ว่าง/ผิดพลาด + เน็ตช้า + PDF · `qa-part-c` ข้อมูลผิดรูปแบบ (ตัวเลข วันที่ ไฟล์ผิดชนิด XSS) + ลืมกดบันทึก
  - `boot-recovery` หลังขึ้นรุ่นใหม่ไฟล์เก่าหาย ต้องไม่จอขาว (กู้เอง 1 ครั้ง แล้วขึ้นปุ่มโหลดใหม่)
  - `qa-mobile` ปุ่มติดตั้งแอป Android / iPhone / เปิดจากไอคอนแล้ว · กันจอดับที่หน้าสถานี/QC · ฟอร์มใบยืนยันเปิดในหน้าเดิมของแอปที่ติดตั้ง · ล็อกอินค้างหลังโหลดใหม่
- รูปยืนยันงานสถานี ปลายทางถึงปลายทาง (ชิ้นแรก → แอดมินอนุมัติ → รูปงานเสร็จ):
  ```powershell
  node tools/qa-r14/e2e-photos.mjs
  ```
- ใบสั่งงาน R&D ทั้งขั้นตอน (สั่ง → รับจากกล่องจดหมาย → บันทึกผล + รูป → แจ้งคนสั่ง → ยกเลิก · พิมพ์ · QC เปิดไม่ได้ · 375 / 768 / 1440 px):
  ```powershell
  node tools/qa-r14/qa-develop.mjs
  ```
- คลังแพทเทิร์น + ใบสั่งตัด (นำเข้า .ai จำลอง → เดาชิ้นเสื้อยืด → ฝ่ายผลิตออกใบจากรายละเอียดงาน → PDF A4 แนวนอน · พนักงานตัด/แอดมินดูอย่างเดียว · ออกใหม่เก็บฉบับเก่า · 375 / 768 / 1440 px) · ลองไฟล์จริงในเครื่องด้วย `$env:QA_PATTERN_FILE` (ห้าม commit ไฟล์จริง):
  ```powershell
  node tools/qa-r14/qa-cut-order.mjs
  ```
- ค่าใช้จ่ายของงาน (ขาดราคา → ใส่ราคา → บันทึก/ยกเลิก · เน็ตหลุด · บทบาทที่ไม่เกี่ยว · 375 / 768 / 1440 px):
  ```powershell
  node tools/qa-r14/qa-job-expenses.mjs
  ```
- รายงานค่าใช้จ่ายต่องาน (ยอดรวม · ขาดราคา · นับซ้ำ · CSV · ใส่ราคาแล้วย้อนกลับ · บทบาทที่ไม่เกี่ยว · 375 / 768 / 1440 px):
  ```powershell
  node tools/qa-r14/qa-job-cost-report.mjs
  ```
- นับคำขอไปฐานข้อมูลต่อการกด 1 ครั้ง และตรวจว่าอีกเครื่องเห็นการเปลี่ยนทุกตาราง (จอที่เปิดค้างต้องเหมือนจอที่เพิ่งโหลดใหม่) · `$env:QA_BASELINE = '1'` = พิมพ์จำนวนอย่างเดียว ใช้วัดโค้ดชุดอื่นเทียบ:
  ```powershell
  node tools/qa-r14/qa-board-requests.mjs
  ```
- กดงานที่ 2 ระหว่างงานแรกกำลังบันทึก · เน็ตหลุดแล้วกดรับเข้าสต็อกซ้ำ · แบบในงานตัดจนผ้าหมด · ช่องที่ฟอร์มบังคับ · โหลดรายชื่อบริษัทใหม่
  ```powershell
  node tools/qa-r14/qa-bug-check.mjs
  ```
- กันข้อมูลหาย: เปิดใบทับใบที่กรอกค้าง · เลขใบของลูกค้าอื่น · อัปโหลดม็อคอัพไม่ผ่าน · เน็ตหลุดตอนกลับมาที่หน้า · ของที่สั่งของงานที่แบ่ง
  ```powershell
  node tools/qa-r14/qa-no-lost-work.mjs
  ```
- จำนวนไม่คลาดเคลื่อน: QC กดซ้ำตอนเน็ตสะดุด · จำนวนที่บริษัทภายนอก · ม็อคอัพของงานที่แบ่ง · พิมพ์บลูทูธทีละใบ
  ```powershell
  node tools/qa-r14/qa-counts.mjs
  ```
- งานค้าง: ใบยืนยันที่กรอกค้างหลายใบ · สลับขนาดระหว่างเตรียมพิมพ์ · ลบวัตถุดิบที่ยังไม่ตัดสต็อก · คำขอส่งออกของงานที่ยกเลิก
  ```powershell
  node tools/qa-r14/qa-leftovers.mjs
  ```
- ผู้บริหารใส่ราคาใบจัดซื้อ ค่าใช้จ่าย และสต็อก
  ```powershell
  node tools/qa-r14/qa-manager-prices.mjs
  ```
- ใบจัดส่ง (ต้นฉบับ + สำเนา ใบละ 1 หน้า A4 · รูปม็อคอัพ · ข้อมูลผู้รับหาย · ลูกค้ารับเอง · บทบาทที่ไม่เกี่ยว · 375 / 768 / 1440 px)
  ```powershell
  node tools/qa-r14/qa-delivery-note.mjs
  ```
- สติกเกอร์ใบปะงาน 50 × 70 มม. (ขนาดกระดาษ 1 หน้า · สแกน QR ที่ 203 dpi · ส่งรูปเข้าแอป · พิมพ์ตรงกับเครื่องพิมพ์บลูทูธจำลอง · A5 เดิม · 375 / 768 / 1440 px)
  ```powershell
  node tools/qa-r14/qa-job-sticker.mjs
  ```
- อ่านสลิปในหน้าค่าใช้จ่าย (สลิปจำลองจาก `slip-fixture.mjs` · ห้ามใช้สลิปจริง)
  ```powershell
  node tools/qa-r14/qa-slip.mjs
  ```
- รายงานงานเคลม (สรุป · สถานี · อาการ · รายเดือน · เงิน · บทบาทที่ไม่เกี่ยว · 375 / 768 / 1440 px):
  ```powershell
  node tools/qa-r14/qa-claim-report.mjs
  ```
- เหรียญอะคริลิค + ไม้ในใบเดียว (ฟอร์ม → PDF สองฉบับ → บันทึก → รายละเอียดงาน · 375 / 768 / 1440 px):
  ```powershell
  node tools/qa-r14/qa-medal-materials.mjs
  ```
- งานเคลมทั้งขั้นตอน (รับ → QC ตรวจ → ผู้บริหารตัดสิน → สถานี → ส่งคืน · ไม่รับ · ผลิตใหม่ · ไทย/พม่า · บทบาทที่ไม่เกี่ยว · 375 / 768 / 1440 px):
  ```powershell
  node tools/qa-r14/qa-claims.mjs
  ```
- พอร์ต 5214 ถูกใช้อยู่ (เช่น อีก session เปิดระบบจำลองค้างไว้): ตั้ง `$env:QA_PORT` / `$env:QA_FILES_PORT` เป็นพอร์ตอื่น แล้ว build ใหม่ให้ `VITE_SUPABASE_URL` / `VITE_FILES_URL` ชี้พอร์ตเดียวกัน · ก่อนรัน `npm test` ใน `app/` ให้ล้าง `VITE_*` ออกจาก env
- ใบยืนยันครบทุกสินค้า (กรอกทุกช่องบังคับ + ตาราง + ตำแหน่ง + ม็อคอัพ 1 จุด แล้วพิมพ์ PDF + ข้อความ + `report.json`):
  ```powershell
  node tools/qa-r14/confirmation-all.mjs <โฟลเดอร์ผลลัพธ์> [tshirt,elephant]
  ```
  ภาพและ PDF ลง `docs/qa/img/` · ตั้ง `$env:QA_IMG_DIR` เป็นโฟลเดอร์อื่นถ้าไม่อยากทับหลักฐานเดิม

## ข้อจำกัดของสภาพแวดล้อมจำลอง

- ไม่มี Supabase Realtime WebSocket push ยกเว้น `qa-board-requests` ที่ส่งสัญญาณเองด้วย `window.__qaRealtime` (หน้าเว็บกดโหลดใหม่ หรือระบบโหลดซ้ำอัตโนมัติหลังเรียก RPC สำเร็จ)
- ข้อมูลฐานข้อมูลและไฟล์ R2 อยู่ในหน่วยความจำทั้งหมด ปิดเซิร์ฟเวอร์แล้วหาย
- ไม่ได้จำลองการส่งคำขอพร้อมกันแบบหลาย Postgres connection แข่งกันระดับ transaction (`PGlite` รันคำสั่งผ่านคิวทีละธุรกรรม)
- ไม่มี pg_cron รัน `inbox_scan` ทุก 5 นาที (หน้าเว็บเรียก `inbox_scan` เองเมื่อเปิดกล่องจดหมาย/โหลดแอป)
