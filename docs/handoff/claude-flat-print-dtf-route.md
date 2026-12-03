# เส้นทาง "พิมพ์ + DTF ผ้าผืน": เย็บก่อนรีดฟิล์ม (3 ธ.ค. · เจ้าของสั่ง)

เจ้าของ: "แก้ พิมพ์ + DTF ของผ้าผืน ให้ไปเย็บก่อน DTF ด้วย" (ต่อจาก DTF ผ้าผืน PR 304)

branch `claude/flat-print-dtf-route` · migration `20261231000000_flat_print_dtf_route.sql` **ยังไม่ลงฐานจริง** · ฐานจริงไม่มีงานผ้าผืนเส้นทาง พิมพ์ + DTF (ไม่ต้องย้ายงาน)

## เปลี่ยนอะไร
- ฐาน: route `print_dtf_flat` "พิมพ์ + DTF ผ้าผืน" = print → press → cut → sew → dtf_press → qc_pack · `uses_film` รวม · `private.guard_flat_dtf` ครอบคลุม 2 คู่ (dtf ↔ dtf_flat · print_dtf ↔ print_dtf_flat) ข้อความบอกเส้นทางที่ต้องเลือก · trigger เดิม (`jobs_guard_flat_dtf`)
- หน้ารับงาน: ผ้าผืนไม่มี "พิมพ์ + DTF" มี "พิมพ์ + DTF ผ้าผืน" · เสื้อผ้ากลับกัน · เลือกไว้แล้วเปลี่ยนสินค้า ใช้เส้นทางคู่ให้เอง (`flatPair`) · คำพม่า
- `DEVELOPMENT.md` 2.2 · คู่มือแอดมิน · qa-suite sim

## ทดสอบ
- `supabase/tests/flat-print-dtf-route.mjs` (ลำดับสถานี · ฟิล์ม · เสื้อผ้าไม่เปลี่ยน · ผ้ายันต์เลือก พิมพ์ + DTF ไม่ได้ · เสื้อเลือกแบบผ้าผืนไม่ได้ · กฎ DTF เดิมยังทำงาน · ผ้ายันต์เริ่มที่พิมพ์) · `flow-routes` เดิน `print_dtf_flat` (ป้ายผ้า) ครบทั้งขึ้น/ไม่ขึ้นตัวอย่าง · ทั้งชุด 2636 + 106 ผ่าน
- app: `routeFitsCategory` / `flatPair` / ฟิล์มของเส้นทางใหม่ · build · lint · 791 + 268 ผ่าน
- ระบบจำลองในเครื่อง 4/4 (375 / 768 / 1440): ตัวเลือกตามสินค้า + สลับ พิมพ์ + DTF ↔ พิมพ์ + DTF ผ้าผืน · ไม่มี console error
