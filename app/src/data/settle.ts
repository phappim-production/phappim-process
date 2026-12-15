// หลังกดบันทึก: รอรอบโหลดที่เห็นการบันทึกนั้นแน่นอน · แต่ละรอบโหลดแค่บางส่วน จึงนับเฉพาะรอบที่เริ่มหลัง Realtime แจ้งการเปลี่ยนของงานนั้น หรือรอบที่โหลดทั้งบอร์ด
export type Settler = {
  loadStarted: (full: boolean) => number
  loadFinished: (index: number) => void
  // since = เวลาที่ส่งคำสั่ง · สัญญาณ Realtime มาถึงก่อนคำตอบของคำสั่งได้
  wait: (job?: string, since?: number) => { done: Promise<void> }
  changed: (job: string | null, at: number) => void
  // มีปุ่มรออยู่แต่บอกไม่ได้ว่าการเปลี่ยนเป็นของปุ่มนั้นหรือไม่ = ต้องโหลดทั้งบอร์ด
  needsFull: (job: string | null) => boolean
  waiting: () => number
}

type Waiter = { job?: string; by: number | null; resolve: () => void }

export function createSettler(): Settler {
  let started = 0
  let finished = 0
  let waiters: Waiter[] = []
  const lastChange = new Map<string, { at: number; load: number }>()
  const release = () => {
    const ready = waiters.filter(w => w.by !== null && w.by <= finished)
    waiters = waiters.filter(w => !ready.includes(w))
    for (const w of ready) w.resolve()
  }
  return {
    loadStarted(full) {
      started++
      if (full) for (const w of waiters) w.by ??= started
      return started
    },
    loadFinished(index) {
      finished = index
      release()
    },
    wait(job, since = Infinity) {
      let resolve: () => void = () => {}
      const done = new Promise<void>(r => { resolve = r })
      const change = job === undefined ? undefined : lastChange.get(job)
      waiters.push({ job, by: change && (change.load > started || change.at >= since) ? change.load : null, resolve })
      release()
      return { done }
    },
    changed(job, at) {
      if (job === null) return
      lastChange.set(job, { at, load: started + 1 })
      for (const w of waiters) if (w.job !== undefined && w.job === job) w.by ??= started + 1
    },
    needsFull: job => waiters.some(w => w.by === null && (w.job === undefined || job === 'all')),
    waiting: () => waiters.length,
  }
}
