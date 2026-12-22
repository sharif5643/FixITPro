'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { th } from 'date-fns/locale'
import { Eye, Loader2, Power, RefreshCw, Shield, ShieldCheck, ShieldOff, Store, Unlock } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage, cn } from '@/lib/utils'

type Mode = 'OFF' | 'WATCH' | 'ENFORCE'
interface GuardRow {
  ip: string; isNetwork: boolean; level: number; reason: string; path: string | null
  lastOffenseAt: string; blockedUntil: string | null; enforced: boolean
}
interface GuardEventRow {
  id: string; ip: string; reason: string; path: string | null; action: string; level: number
  until: string | null; createdAt: string; shopName: string | null
}
interface GuardView {
  mode: Mode
  stats: { offenses24h: number; blocked7d: number; wouldBlock7d: number; sparedShops7d: number; shopIps: number }
  active: GuardRow[]
  events: GuardEventRow[]
}

const REASON: Record<string, string> = {
  SCAN: 'สแกนหาช่องโหว่',
  LOGIN_FAIL: 'ใส่รหัสผ่านผิดรัว ๆ',
  NOT_FOUND_FLOOD: 'ขอข้อมูลที่ไม่มีอยู่รัว ๆ',
  DENIED_FLOOD: 'ถูกปฏิเสธสิทธิ์รัว ๆ',
  RATE_LIMIT: 'ยิงคำขอถี่เกินกำหนด',
  NETWORK: 'หลายเครื่องในวงเดียวกันสแกน',
  ADMIN: 'แอดมินปลดบล็อก',
}
const ACTION: Record<string, { label: string; cls: string }> = {
  BLOCK:       { label: 'บล็อกแล้ว',          cls: 'bg-red-500/15 text-red-300 border-red-500/30' },
  WOULD_BLOCK: { label: 'จะบล็อก (ดูอย่างเดียว)', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  SPARED_SHOP: { label: 'ไม่บล็อก — IP ของร้าน', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  UNBLOCK:     { label: 'ปลดบล็อก',            cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
}
const STEP = ['', '15 นาที', '1 ชั่วโมง', '1 วัน', '7 วัน']
const MODES: { mode: Mode; label: string; hint: string; icon: React.ElementType; on: string }[] = [
  { mode: 'OFF',     label: 'ปิด',            hint: 'ไม่จด ไม่บล็อก',                         icon: Power,       on: 'border-slate-400 bg-slate-700/60' },
  { mode: 'WATCH',   label: 'ดูอย่างเดียว',     hint: 'จดว่าจะบล็อกใคร แต่ยังไม่บล็อกจริง',     icon: Eye,         on: 'border-amber-400 bg-amber-500/10' },
  { mode: 'ENFORCE', label: 'บล็อกจริง',       hint: 'บล็อกตามขั้นบันได ร้านค้าไม่โดน',         icon: ShieldCheck, on: 'border-emerald-400 bg-emerald-500/10' },
]

const when = (iso: string | null) => (iso ? format(new Date(iso), 'd MMM HH:mm', { locale: th }) : '—')

export default function GuardPage() {
  const qc = useQueryClient()
  const [confirm, setConfirm] = useState<Mode | null>(null)
  const { data, isLoading, isFetching, refetch } = useQuery<GuardView>({
    queryKey: ['super-admin', 'guard'],
    queryFn: () => api.get('/super-admin/guard').then((r) => r.data),
    refetchInterval: 60_000,
  })
  const setMode = useMutation({
    mutationFn: (mode: Mode) => api.patch('/super-admin/guard/mode', { mode }),
    onSuccess: () => { setConfirm(null); toast.success('เปลี่ยนโหมดแล้ว'); qc.invalidateQueries({ queryKey: ['super-admin', 'guard'] }) },
    onError: (e) => toast.error(apiErrorMessage(e)),
  })
  const unblock = useMutation({
    mutationFn: (ip: string) => api.post('/super-admin/guard/unblock', { ip }),
    onSuccess: (_r, ip) => { toast.success(`ปลดบล็อก ${ip} แล้ว`); qc.invalidateQueries({ queryKey: ['super-admin', 'guard'] }) },
    onError: (e) => toast.error(apiErrorMessage(e)),
  })

  if (isLoading || !data) {
    return <div className="flex items-center gap-2 p-8 text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> กำลังโหลด…</div>
  }
  const s = data.stats

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-100"><Shield className="h-5 w-5 text-emerald-400" /> FixIT Guard</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">
            จับคนที่โจมตีเว็บ แล้วบล็อกเป็นขั้นบันได 15 นาที → 1 ชั่วโมง → 1 วัน → 7 วัน · เงียบไป 7 วันเริ่มนับใหม่ ·
            IP ที่ร้านค้าเข้าระบบอยู่ไม่ถูกบล็อก · ไม่บล็อกทั้งผู้ให้บริการเน็ต
          </p>
        </div>
        <button onClick={() => refetch()} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800">
          <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} /> รีเฟรช
        </button>
      </header>

      <section aria-label="โหมด" className="grid gap-3 sm:grid-cols-3">
        {MODES.map((m) => {
          const active = data.mode === m.mode
          return (
            <button
              key={m.mode}
              type="button"
              disabled={active || setMode.isPending}
              onClick={() => (m.mode === 'ENFORCE' ? setConfirm('ENFORCE') : setMode.mutate(m.mode))}
              className={cn('rounded-xl border p-4 text-left transition', active ? m.on : 'border-slate-700 bg-slate-900 hover:bg-slate-800')}
            >
              <span className="flex items-center gap-2 font-semibold text-slate-100">
                <m.icon className="h-4 w-4" /> {m.label}
                {active && <span className="ml-auto rounded-full bg-white/10 px-2 py-0.5 text-xs">ใช้อยู่</span>}
              </span>
              <span className="mt-1 block text-xs text-slate-400">{m.hint}</span>
            </button>
          )
        })}
      </section>

      {confirm === 'ENFORCE' && (
        <div role="alertdialog" className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm text-slate-200">
          <p className="font-semibold">เปิดบล็อกจริง?</p>
          <p className="mt-1 text-slate-300">
            ช่วงดูอย่างเดียวมี “ไม่บล็อก — IP ของร้าน” {s.sparedShops7d} ครั้ง และ “จะบล็อก” {s.wouldBlock7d} ครั้งใน 7 วัน —
            ดูรายการด้านล่างก่อนว่าไม่มีลูกค้าจริงปนอยู่ ถ้ามีปัญหา กด “ดูอย่างเดียว” เพื่อปลดทุก IP ได้ทันที
          </p>
          <div className="mt-3 flex gap-2">
            <button onClick={() => setMode.mutate('ENFORCE')} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500">
              {setMode.isPending ? 'กำลังเปลี่ยน…' : 'เปิดบล็อกจริง'}
            </button>
            <button onClick={() => setConfirm(null)} className="rounded-lg border border-slate-600 px-4 py-2 text-slate-300 hover:bg-slate-800">ยกเลิก</button>
          </div>
        </div>
      )}

      <section aria-label="สรุป" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          { label: 'โจมตีใน 24 ชม.', v: s.offenses24h },
          { label: 'บล็อกจริง 7 วัน', v: s.blocked7d },
          { label: 'จะบล็อก 7 วัน', v: s.wouldBlock7d },
          { label: 'IP ร้านที่ไม่บล็อก 7 วัน', v: s.sparedShops7d },
          { label: 'IP ร้านค้าที่รู้จัก', v: s.shopIps },
        ].map((c) => (
          <div key={c.label} className="rounded-xl border border-slate-700 bg-slate-900 p-3">
            <div className="text-xs text-slate-400">{c.label}</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-slate-100">{c.v.toLocaleString()}</div>
          </div>
        ))}
      </section>

      <section className="rounded-xl border border-slate-700 bg-slate-900">
        <h2 className="border-b border-slate-700 px-4 py-3 font-semibold text-slate-100">
          {data.mode === 'ENFORCE' ? 'กำลังบล็อกอยู่' : 'จะถูกบล็อก (ถ้าเปิดบล็อกจริง)'} · {data.active.length}
        </h2>
        {data.active.length === 0 ? (
          <p className="px-4 py-6 text-sm text-slate-400">ไม่มี</p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {data.active.map((r) => (
              <li key={r.ip} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
                <span className="font-mono text-slate-100">{r.ip}</span>
                {r.isNetwork && <span className="rounded bg-violet-500/15 px-1.5 text-xs text-violet-300">ทั้งวง</span>}
                <span className="text-slate-300">{REASON[r.reason] ?? r.reason}</span>
                <span className="text-slate-400">
                  {r.isNetwork ? '1 วัน' : `ขั้น ${r.level} (${STEP[r.level] ?? '—'})`} ถึง {when(r.blockedUntil)}
                </span>
                {r.path && <span className="max-w-[260px] truncate font-mono text-xs text-slate-500" title={r.path}>{r.path}</span>}
                <button
                  onClick={() => unblock.mutate(r.ip)}
                  disabled={unblock.isPending}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-slate-600 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
                >
                  <Unlock className="h-3.5 w-3.5" /> ปลดบล็อก
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-slate-700 bg-slate-900">
        <h2 className="border-b border-slate-700 px-4 py-3 font-semibold text-slate-100">เหตุการณ์ล่าสุด</h2>
        {data.events.length === 0 ? (
          <p className="flex items-center gap-2 px-4 py-6 text-sm text-slate-400"><ShieldOff className="h-4 w-4" /> ยังไม่มีเหตุการณ์</p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {data.events.map((e) => {
              const a = ACTION[e.action] ?? { label: e.action, cls: 'border-slate-600 text-slate-300' }
              return (
                <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
                  <span className="w-24 shrink-0 text-xs text-slate-500">{when(e.createdAt)}</span>
                  <span className={cn('rounded-full border px-2 py-0.5 text-xs', a.cls)}>{a.label}</span>
                  <span className="font-mono text-slate-200">{e.ip}</span>
                  <span className="text-slate-300">{REASON[e.reason] ?? e.reason}</span>
                  {e.level > 0 && e.action !== 'SPARED_SHOP' && <span className="text-xs text-slate-400">ขั้น {e.level}</span>}
                  {e.shopName && <span className="inline-flex items-center gap-1 text-xs text-sky-300"><Store className="h-3.5 w-3.5" />{e.shopName}</span>}
                  {e.path && <span className="max-w-[260px] truncate font-mono text-xs text-slate-500" title={e.path}>{e.path}</span>}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
