import { useState, type MouseEvent } from 'react'

// AppUpdate ไม่โหลดรุ่นใหม่เองตราบใดที่หน้ามี data-unsaved
export function useUnsaved() {
  const [touched, setTouched] = useState(false)
  return {
    'data-unsaved': touched || undefined,
    onChange: () => setTouched(true),
    onClick: (e: MouseEvent) => { if (e.target instanceof Element && e.target.closest('button')) setTouched(true) },
  }
}
