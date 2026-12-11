// ช่องตัวเลขที่มีคำไทย/พม่าในช่องใช้ type=text เพราะ Chrome บน Windows ตัดหัว ใ และวรรณยุกต์ใน type=number
export const numericText = { type: 'text', inputMode: 'numeric', pattern: '[0-9]*', autoComplete: 'off' } as const
export const digitsOnly = (v: string) => v.replace(/\D/g, '')
