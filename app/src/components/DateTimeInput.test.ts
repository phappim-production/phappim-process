import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { DateInput, DateTimeInput, TimeInput } from './DateTimeInput'

const noop = () => {}

it('ช่องวันที่แสดงวัน · เดือนไทย · ปี พ.ศ. ไม่ใช้ช่องวันที่ของเบราว์เซอร์', () => {
  const html = renderToStaticMarkup(createElement(DateInput, { value: '2026-12-20', onChange: noop }))
  expect(html).not.toMatch(/type="date"/)
  expect(html).toMatch(/<option value="20" selected="">20<\/option>/)
  expect(html).toMatch(/<option value="12" selected="">ธ\.ค\.<\/option>/)
  expect(html).toMatch(/<option value="2026" selected="">2569<\/option>/)
})

it('วันก่อนวันต่ำสุดถูกปิดให้เลือกไม่ได้', () => {
  const html = renderToStaticMarkup(createElement(DateInput, { value: '2026-12-20', onChange: noop, min: '2026-12-10' }))
  expect(html).toMatch(/<option value="09" disabled="">9<\/option>/)
  expect(html).toMatch(/<option value="10">10<\/option>/)
  expect(html).toMatch(/<option value="11" disabled="">พ\.ย\.<\/option>/)
})

it('ช่องเวลาเป็น 00–23 ไม่มี AM/PM', () => {
  const html = renderToStaticMarkup(createElement(TimeInput, { value: '14:30', onChange: noop }))
  expect(html).not.toMatch(/type="time"|AM|PM/)
  expect(html).toMatch(/<option value="00">00<\/option>/)
  expect(html).toMatch(/<option value="23">23<\/option>/)
  expect(html).toMatch(/<option value="14" selected="">14<\/option>/)
  expect(html).toMatch(/<option value="30" selected="">30<\/option>/)
})

it('ช่องวันเวลาแยกวันกับเวลาจากค่า YYYY-MM-DDTHH:MM', () => {
  const html = renderToStaticMarkup(createElement(DateTimeInput, { value: '2026-12-21T09:15', onChange: noop }))
  expect(html).not.toMatch(/datetime-local/)
  expect(html).toMatch(/<option value="21" selected="">21<\/option>/)
  expect(html).toMatch(/<option value="09" selected="">09<\/option>/)
  expect(html).toMatch(/<option value="15" selected="">15<\/option>/)
})
