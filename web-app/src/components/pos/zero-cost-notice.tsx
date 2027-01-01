'use client'

import { useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage, cn, formatThaiMoney } from '@/lib/utils'
import { useAuthStore } from '@/store/auth.store'

/**
 * A product sold with no cost counts its whole price as profit, and the shop only finds out in
 * the profit report. The cost reaches the screen only for people allowed to see it (costPrice is
 * missing for everyone else), so only they see this. The owner types the cost right here: it is
 * saved on the product, the bills already sold with no cost are corrected too, and the sale being
 * made records the right cost.
 */
export function hasZeroCost(costPrice: number | string | null | undefined): boolean {
  if (costPrice == null || costPrice === '') return false
  const n = Number(costPrice)
  return Number.isFinite(n) && n <= 0
}

export function ZeroCostNotice({
  product, dark = false, className,
}: {
  product: { id: string; costPrice?: number | string | null }
  dark?: boolean
  className?: string
}) {
  const role = useAuthStore((s) => s.user?.role)
  const canFix = role === 'OWNER'
  const [open, setOpen] = useState(false)
  const [cost, setCost] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedCost, setSavedCost] = useState<number | null>(null)

  if (savedCost != null || !hasZeroCost(product.costPrice)) return null

  async function save() {
    const n = Number(cost)
    if (!(n > 0)) { toast.error('ใส่ราคาทุนที่มากกว่า 0'); return }
    setSaving(true)
    try {
      const r = (await api.post('/reports/fix-cost', { productId: product.id, costPrice: n, fixBills: true })).data as { linesFixed?: number }
      toast.success(`บันทึกทุน ${formatThaiMoney(n)} แล้ว${r?.linesFixed ? ` · แก้บิลเก่าให้ ${r.linesFixed} รายการ` : ''}`)
      setSavedCost(n)
    } catch (e) {
      toast.error(apiErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const tone = dark
    ? 'text-amber-300'
    : 'text-amber-700 dark:text-amber-400'
  return (
    <div className={cn('mt-1', className)} onClick={(e) => e.stopPropagation()}>
      <span className={cn('flex flex-wrap items-center gap-x-1 text-[11px] font-semibold', tone)}>
        <AlertTriangle className="h-3 w-3 shrink-0" />
        ยังไม่ได้ใส่ต้นทุน — กำไรจะนับเต็มราคา
        {canFix && !open && (
          <button type="button" onClick={() => setOpen(true)} className="underline underline-offset-2">ใส่ทุน</button>
        )}
        {!canFix && <span className="font-normal">(แจ้งเจ้าของร้าน)</span>}
      </span>
      {open && (
        <div className="mt-1 flex items-center gap-1.5">
          <input
            type="number" inputMode="decimal" min={0} step="any" autoFocus
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void save() }}
            placeholder="ทุนต่อชิ้น ฿"
            aria-label="ราคาทุนต่อชิ้น"
            className="h-9 w-28 rounded-lg border border-amber-300 bg-white px-2 text-sm tabular-nums text-slate-900 outline-none focus:ring-2 focus:ring-amber-400 dark:border-amber-700 dark:bg-slate-900 dark:text-white"
          />
          <button
            type="button" onClick={() => void save()} disabled={saving}
            className="inline-flex h-9 items-center gap-1 rounded-lg bg-amber-500 px-3 text-sm font-semibold text-white disabled:opacity-60"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} บันทึก
          </button>
          <button type="button" onClick={() => setOpen(false)} className={cn('h-9 px-2 text-sm', dark ? 'text-slate-400' : 'text-slate-500')}>ยกเลิก</button>
        </div>
      )}
    </div>
  )
}
