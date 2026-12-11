import { expect, it } from 'vitest'
import { MY } from '../../i18n/my'
import { SHEET_WORDS } from './sheetWords'

it('คำบนใบสั่งตัดและชื่อชิ้นที่ใช้บ่อยมีคำแปลพม่าครบ (คนตัดผ้าอ่านพม่า)', () => {
  expect(SHEET_WORDS.filter(w => !(w in MY))).toEqual([])
})
