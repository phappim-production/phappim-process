import { useState } from 'react'
import { Card } from '../../components/ui'
import { primaryBtn, secondaryBtn } from '../../components/Dialog'
import { defaultStandard, GROUP_KEYS, IN, RULE_INFO, type GroupKey, type Rule, type RuleKey, type SizeRow, type Standard } from '../../proto/placement'
import { saveStandard, type StandardRow } from '../../data/placement'

const cell = 'h-11 w-20 rounded-lg border border-line bg-card px-2 text-right tabular-nums disabled:bg-paper disabled:text-muted'
const th = 'px-2 py-2 text-center text-sm font-semibold text-muted'
const num = (v: string) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export function StandardEditor({ row, canEdit, onSaved }: { row: StandardRow; canEdit: boolean; onSaved: (saved: StandardRow) => void }) {
  const [std, setStd] = useState<Standard>(row.data)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const update = (next: Standard) => { setStd(next); setDirty(true); setMsg(null) }
  const setSize = (id: SizeRow['id'], patch: Partial<SizeRow>) => update({ ...std, sizes: std.sizes.map(s => (s.id === id ? { ...s, ...patch } : s)) })
  const setRule = (k: RuleKey, patch: Partial<Rule>) => update({ ...std, rules: { ...std.rules, [k]: { ...std.rules[k], ...patch } } })
  const setGroup = (g: GroupKey, patch: Partial<Standard['groups'][GroupKey]>) => update({ ...std, groups: { ...std.groups, [g]: { ...std.groups[g], ...patch } } })
  const usedGroups = GROUP_KEYS.filter(g => std.sizes.some(s => s.group === g))

  const save = async () => {
    setBusy(true)
    const r = await saveStandard(std, row.version)
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: r.reason }); return }
    setDirty(false)
    setMsg({ ok: true, text: 'บันทึกมาตรฐานโรงงานแล้ว ผังที่สร้างใหม่จะใช้ค่านี้' })
    onSaved({ data: std, version: r.data, saved: true, updatedAt: new Date().toISOString() })
  }

  return (
    <fieldset disabled={busy} data-unsaved={dirty || undefined} className="grid min-w-0 gap-4">
      {!row.saved && <p className="rounded-xl bg-warn-soft px-4 py-3 text-warn">ยังไม่เคยบันทึกมาตรฐานโรงงาน ตอนนี้ใช้ค่าเริ่มต้น (รอบอก/ความยาวจากตารางไซซ์ภาพพิมพ์ 142 · กฎวางตามแนวปฏิบัติสากล) ตรวจแล้วกดบันทึก</p>}
      {!canEdit && <p className="rounded-xl bg-paper px-4 py-3 text-muted">ดูได้อย่างเดียว · เจ้าของระบบและแอดมินเป็นผู้แก้มาตรฐาน</p>}
      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="grid min-w-0 gap-3 p-4">
          <h2 className="text-lg font-bold">ตารางไซซ์เสื้อ (ซม. วัดวางราบ)</h2>
          <p className="text-sm text-muted">ความยาววัดจากยอดไหล่ถึงชายเสื้อ · ระยะห่างคอและขนาดฟิล์มคำนวณจากกฎด้านขวา ไม่ขึ้นกับไหล่/แขน (ใช้วาดภาพและเตือนชนตะเข็บ) · แขนวัดจากตะเข็บไหล่ถึงปลายแขน · แขนยาวค่าเริ่มต้นฐาน 23" ที่อก 42 (ขนาดเสื้อแขนยาว FS ของโรงงาน) ไซซ์อื่นประมาณ ±0.5"</p>
          <div className="overflow-x-auto">
            <table className="w-full tabular-nums">
              <thead><tr><th className={th}>ไซซ์</th><th className={th}>รอบอก</th><th className={th}>ความยาว</th><th className={th}>ไหล่</th><th className={th}>แขนสั้น</th><th className={th}>แขนยาว</th><th className={th}>กลุ่ม</th></tr></thead>
              <tbody>
                {std.sizes.map(s => (
                  <tr key={s.id} className="border-t border-line">
                    <td className="px-2 font-bold">{s.id}<span className="block text-xs font-normal text-muted">{(s.chest / IN).toFixed(1)}"</span></td>
                    {(['chest', 'length', 'shoulder', 'sleeve', 'longSleeve'] as const).map(f => (
                      <td key={f} className="px-1 py-1"><input type="number" step="0.1" min="1" inputMode="decimal" disabled={!canEdit} className={cell} aria-label={`${f} ${s.id}`}
                        value={s[f]} onChange={e => { const v = num(e.target.value); if (v && v > 0) setSize(s.id, { [f]: v }) }}
                        onBlur={e => { if (num(e.target.value) !== s[f]) e.target.value = String(s[f]) }} /></td>
                    ))}
                    <td className="px-1 py-1"><select disabled={!canEdit} className={`${cell} w-16 text-left`} aria-label={`กลุ่ม ${s.id}`} value={s.group}
                      onChange={e => setSize(s.id, { group: e.target.value as GroupKey })}>{GROUP_KEYS.map(g => <option key={g}>{g}</option>)}</select></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-4">
            {(['shoulder', 'sleeve', 'longSleeve'] as const).map(f => (
              <label key={f} className="inline-flex min-h-12 items-center gap-2">
                <input type="checkbox" className="size-5" disabled={!canEdit} checked={std.measured[f]}
                  onChange={e => update({ ...std, measured: { ...std.measured, [f]: e.target.checked } })} />
                {f === 'shoulder' ? 'ไหล่วัดจากเสื้อจริงแล้ว' : f === 'sleeve' ? 'แขนสั้นวัดจากเสื้อจริงแล้ว' : 'แขนยาววัดจากเสื้อจริงแล้ว'}
              </label>
            ))}
          </div>
          <h3 className="font-bold">กลุ่มไซซ์</h3>
          <p className="text-sm text-muted">มาตรฐานสากล: S–XL ใช้ลายขนาดเดียวกัน · 2XL ขึ้นไปขยายได้ไม่เกิน 15% และวางต่ำลง (2.75–3.75" ใต้คอ แทน 2.5–3")</p>
          <table className="w-full tabular-nums">
            <thead><tr><th className={th}>กลุ่ม</th><th className={`${th} text-left`}>ไซซ์</th><th className={th}>ขยายลาย %</th><th className={th}>เลื่อนลง (ซม.)</th></tr></thead>
            <tbody>
              {usedGroups.map(g => (
                <tr key={g} className="border-t border-line">
                  <td className="px-2 font-bold">{g}</td>
                  <td className="px-2">{std.sizes.filter(s => s.group === g).map(s => s.id).join(', ')}</td>
                  <td className="px-1 py-1"><input type="number" step="1" min="50" disabled={!canEdit} className={cell} aria-label={`ขยายลาย กลุ่ม ${g}`} value={std.groups[g].scale}
                    onChange={e => { const v = num(e.target.value); if (v && v > 0) setGroup(g, { scale: v }) }}
                    onBlur={e => { if (num(e.target.value) !== std.groups[g].scale) e.target.value = String(std.groups[g].scale) }} /></td>
                  <td className="px-1 py-1"><input type="number" step="0.1" disabled={!canEdit} className={cell} aria-label={`เลื่อนลง กลุ่ม ${g}`} value={std.groups[g].drop}
                    onChange={e => { const v = num(e.target.value); if (v !== null && e.target.value.trim() !== '') setGroup(g, { drop: v }) }}
                    onBlur={e => { if (num(e.target.value) !== std.groups[g].drop || e.target.value.trim() === '') e.target.value = String(std.groups[g].drop) }} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card className="grid min-w-0 content-start gap-3 p-4">
          <h2 className="text-lg font-bold">กฎการวางโลโก้ (ไซซ์ S–XL)</h2>
          <p className="text-sm text-muted">ค่าเริ่มต้นตามแนวปฏิบัติสากลของงานสกรีน/DTF (โปสเตอร์ตำแหน่งพิมพ์ Ryonet/ScreenPrinting.com · Ninja Transfers · Rush Order Tees) · หน้าวัดจากตะเข็บคอกึ่งกลาง หลังวัดจากตะเข็บคอหลัง แขนวัดจากปลายแขน</p>
          <div className="overflow-x-auto">
            <table className="w-full tabular-nums">
              <thead><tr><th className={`${th} text-left`}>ตำแหน่ง</th><th className={th}>กว้าง</th><th className={th}>กว้างสุด</th><th className={th}>ระยะ</th><th className={th}>วัดถึง</th><th className={th}>จากกลาง</th></tr></thead>
              <tbody>
                {(Object.keys(std.rules) as RuleKey[]).map(k => {
                  const r = std.rules[k]
                  return (
                    <tr key={k} className="border-t border-line align-top">
                      <td className="min-w-44 px-2 py-1"><b>{RULE_INFO[k].label}</b><span className="block text-xs text-muted">สากล: {RULE_INFO[k].source}</span></td>
                      {(['w', 'wMax', 'pos'] as const).map(f => (
                        <td key={f} className="px-1 py-1"><input type="number" step="0.1" disabled={!canEdit} className={cell} aria-label={`${RULE_INFO[k].label} ${f}`} value={r[f]}
                          onChange={e => { const v = num(e.target.value); if (v !== null && e.target.value.trim() !== '' && (f === 'pos' || v > 0)) setRule(k, { [f]: v }) }}
                          onBlur={e => { if (num(e.target.value) !== r[f] || e.target.value.trim() === '') e.target.value = String(r[f]) }} /></td>
                      ))}
                      <td className="px-1 py-1"><select disabled={!canEdit} className={`${cell} w-24 text-left`} aria-label={`${RULE_INFO[k].label} วัดถึง`} value={r.anchor}
                        onChange={e => setRule(k, { anchor: e.target.value === 'center' ? 'center' : 'top' })}><option value="top">ขอบบน</option><option value="center">กึ่งกลาง</option></select></td>
                      <td className="px-1 py-1">{k === 'chest'
                        ? <input type="number" step="0.1" disabled={!canEdit} className={cell} aria-label="อกซ้าย/ขวา ห่างจากกลาง" value={r.x}
                            onChange={e => { const v = num(e.target.value); if (v !== null && e.target.value.trim() !== '' && v >= 0) setRule(k, { x: v }) }}
                            onBlur={e => { if (num(e.target.value) !== r.x || e.target.value.trim() === '') e.target.value = String(r.x) }} />
                        : <span className="text-sm text-muted">กึ่งกลาง</span>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-muted">"วัดถึง กึ่งกลาง" = มาตรฐานกำหนดระยะถึงกึ่งกลางโลโก้ ระบบแปลงเป็นระยะถึงขอบบนให้ฝ่ายผลิตวัดตาม · โปโลเลื่อนหลบปกและสาบกระดุมให้อัตโนมัติ (มาตรฐานสากลไม่ได้กำหนดโปโล)</p>
        </Card>
      </div>
      {canEdit && (
        <Card className="flex flex-wrap items-center gap-3 p-4">
          <p className="min-w-0 flex-1 text-sm text-muted">
            {dirty ? 'มีการแก้ไขที่ยังไม่บันทึก' : row.updatedAt ? `บันทึกล่าสุด ${new Date(row.updatedAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })} · ฉบับ ${row.version}` : 'ยังไม่เคยบันทึก'}
          </p>
          {confirmReset ? (
            <span className="flex flex-wrap items-center gap-2">
              <span>คืนค่าเริ่มต้นในหน้านี้? (ยังไม่บันทึกจนกว่าจะกดบันทึก)</span>
              <button type="button" className={secondaryBtn} onClick={() => setConfirmReset(false)}>ยกเลิก</button>
              <button type="button" className={secondaryBtn} onClick={() => { update(defaultStandard()); setConfirmReset(false) }}>คืนค่าเริ่มต้น</button>
            </span>
          ) : <button type="button" className={secondaryBtn} onClick={() => setConfirmReset(true)}>คืนค่าเริ่มต้น</button>}
          <button type="button" className={primaryBtn} disabled={busy || (!dirty && row.saved)} onClick={() => void save()}>
            {busy ? 'กำลังบันทึก…' : 'บันทึกเป็นมาตรฐานโรงงาน'}
          </button>
          {msg && <p role={msg.ok ? 'status' : 'alert'} className={`w-full ${msg.ok ? 'text-ok' : 'text-danger'}`}>{msg.text}</p>}
          {!dirty && row.saved && <p className="w-full text-sm text-muted">ปุ่มบันทึกจะกดได้เมื่อมีการแก้ไข</p>}
        </Card>
      )}
    </fieldset>
  )
}
