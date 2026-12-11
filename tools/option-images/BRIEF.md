# บรีฟ Codex: รูปตัวอย่างตัวเลือกในใบยืนยันการผลิต

## ใช้ทำอะไร
ฟอร์มใบยืนยันการผลิต (`production-confirmation.html`) แสดงรูปเล็กข้างตัวเลือก (เช่น คอวี · ปกจีน · ลา 2 เข็ม) ให้ลูกค้ากับฝ่ายผลิตเห็นตรงกันว่าเลือกแบบไหน
- บนจอแสดง 96×96 px ครอปกลางเป็นสี่เหลี่ยมจัตุรัส · ใน PDF ที่ลูกค้าเซ็นแสดง 22×22 มม.
- ต้นแบบที่ใช้อยู่แล้ว: `assets/hem-fold.webp` (พับริมเย็บ) และ `assets/hem-roll.webp` (ม้วนริม) · รูปใหม่ต้องเข้าชุดกับสองรูปนี้

## สไตล์ (ทุกรูปเหมือนกัน)
ภาพถ่ายสินค้าสมจริง (photorealistic product photo) ระยะใกล้ พื้นหลังขาวเรียบหรือเทาอ่อนมาก แสงสตูดิโอนุ่มจากซ้ายบน เงาอ่อน ภาพคม
- **จุดที่ตัวเลือกพูดถึงต้องอยู่กลางภาพและใหญ่** (มองรู้เรื่องที่ขนาด 96 px) · ไม่ใส่ของประกอบฉาก ไม่มีคน ไม่มีมือ
- ผ้าสีกลาง (เทาอ่อน ขาว เบจ ผ้าดิบ) เว้นแต่รายการระบุสี · **ห้ามมีตัวอักษร ตัวเลข โลโก้ ลายน้ำ ป้ายแบรนด์** ทุกชนิด
- รายละเอียดการเย็บต้องถูกตามจริง (จำนวนเส้นด้าย รูปทรงปก ทิศตะเข็บ) · ถูกต้องสำคัญกว่าสวย
- สัดส่วน 1:1 (1024×1024)

## รายการ
อยู่ใน `manifest.json` (68 รูป) · แต่ละรายการมี `id` (ชื่อไฟล์) และ `subject` (สิ่งที่ต้องอยู่ในภาพ) · `opts` คือชื่อตัวเลือกในฟอร์มที่จะใช้รูปนี้ ไม่ต้องใส่ในภาพ

prompt ต่อรูป = `subject` + ประโยคสไตล์นี้:
> Square 1:1 photorealistic e-commerce detail photo, the feature centred and filling most of the frame, seamless pure white background, soft studio light from the upper left, gentle shadow, sharp focus, neutral colours. No text, no letters, no numbers, no logos, no labels, no watermark, no people, no hands, no props.

## ส่งงาน
- บันทึกเป็น PNG ที่ `tools/option-images/raw/<id>.png` (ไม่เขียนทับไฟล์ที่มีอยู่แล้ว)
- ห้ามแก้ไฟล์อื่นใน repo · ห้าม commit · ห้ามแตะ git
- รูปไหนทำแล้วผิดหลังลองใหม่ 1 ครั้ง ข้ามไปและจดใน `tools/option-images/raw/NOTES.md` ว่าผิดตรงไหน
- Claude ตรวจทุกรูป (`python process.py` ย่อเป็น WebP 320×320 ใน `out/` + แผ่นรวมรูป `sheet-*.png`) แล้วฝังลงฟอร์มด้วย `python embed.py`
- `raw/` และแผ่นรวมรูปไม่เข้า git (ใหญ่) · เข้า git เฉพาะ `out/*.webp` · เพิ่ม/แก้รูป = แก้ `manifest.json` → ทำรูปใหม่ → `process.py` → `embed.py` → `npm test` ใน `app/`
