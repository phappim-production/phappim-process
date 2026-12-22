export type ProfileResult<P> =
  | { status: 'ready'; profile: P }
  | { status: 'unassigned' | 'inactive' | 'error' }

export type ProfileLookup<P> = { userId: string; result: ProfileResult<P> }

// ตรวจซ้ำแล้วเน็ตหลุดต้องไม่ปิดหน้าที่กำลังกรอก · ถูกปิดบัญชีหรือถอดบทบาทยังมีผลทันที
export function nextLookup<P>(before: ProfileLookup<P> | null, next: ProfileLookup<P>): ProfileLookup<P> {
  const keep = next.result.status === 'error' && before?.userId === next.userId && before.result.status === 'ready'
  return keep ? before : next
}
