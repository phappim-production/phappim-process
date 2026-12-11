import { FABRIC_LABEL, TEE_PIECES } from '../../proto/patternImport'

export const SHEET_WORDS = [
  'ใบสั่งตัด', 'ฉบับที่ {n}', 'กำหนดส่ง', 'รวม', 'เสื้อ', 'ไซซ์', 'ผ้า', 'ผู้ตัด', 'ผู้ตรวจ', 'วันที่', 'หมายเหตุ', 'ตัว', 'ชิ้น',
  'ผังวางตัด', 'ผังวางตัดแต่ละไซซ์', '1 ตัว = {n} ชิ้น', 'ตัวละ {n} ชิ้น', 'ตัด {n} ตัว', 'หน้าผ้า {n} ซม. · ยาว {m} ซม.',
  ...Object.values(FABRIC_LABEL), ...TEE_PIECES.map(p => p.th),
] as const
