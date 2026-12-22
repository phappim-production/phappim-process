// ฟอนต์เว็บและรูปโหลดเมื่อใช้จริง · ถ้าพิมพ์ก่อนโหลดเสร็จ ใบจะออกเป็นฟอนต์สำรองหรือไม่มีรูป
export async function printWhenFontsReady(timeoutMs = 4000, wanted = () => true) {
  if (typeof document !== 'undefined' && document.fonts) {
    const fonts = ['400', '600', '700'].flatMap(w => ['Noto Sans Thai', 'Sarabun'].map(f => document.fonts.load(`${w} 12px "${f}"`, 'ใบงาน')))
    const images = Array.from(document.images).filter(img => !img.complete).map(img => img.decode().catch(() => undefined))
    const loads = [...fonts, ...images]
    await Promise.race([Promise.all(loads).catch(() => undefined), new Promise(r => setTimeout(r, timeoutMs))])
  }
  if (wanted()) window.print()
}
