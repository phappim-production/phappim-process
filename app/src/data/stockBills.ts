import { mockupProblem, shrinkImage, uploadMockup } from './mockups'
import { BILL_FOLDER } from './stock'

// บิลต้องอ่านตัวเลขได้ จึงย่อน้อยกว่ารูปทั่วไป
export async function uploadBills(files: readonly File[]): Promise<{ ok: true; paths: string[] } | { ok: false; reason: string }> {
  const paths: string[] = []
  for (const [i, file] of files.entries()) {
    const bad = mockupProblem(file)
    if (bad) return { ok: false, reason: `รูปบิลที่ ${i + 1}: ${bad}` }
    const up = await uploadMockup(BILL_FOLDER, await shrinkImage(file, 1600))
    if (!up.ok) return { ok: false, reason: `รูปบิลที่ ${i + 1}: ${up.reason}` }
    paths.push(up.path)
  }
  return { ok: true, paths }
}
