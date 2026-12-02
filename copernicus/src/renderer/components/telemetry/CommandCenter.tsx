import React, { useEffect, useState } from 'react'
import { Activity, Coins, Clock, Cpu, Hash, TrendingUp } from 'lucide-react'
import { useIpcError } from '../../hooks/useIpcError'
import { unwrapIpc } from '../../types/ipc'
import { useTelemetryStore } from '../../store/telemetryStore'
import { useWorkspaceStore } from '../../store/workspace'

interface RecentCall {
  id?: number
  session_id?: string
  panel_id?: string
  model_id?: string
  provider?: string
  tokens_in?: number
  tokens_out?: number
  cost_usd?: number
  created_at?: string
}

interface CostByModel {
  model_id?: string
  provider?: string
  call_count?: number
  tokens_in?: number
  tokens_out?: number
  total_cost?: number
}

interface DailyCost {
  day?: string
  total_cost?: number
  total_tokens?: number
}

function StatCard({
  label,
  value,
  accent,
  icon: Icon,
}: {
  label: string
  value: string
  accent?: boolean
  icon: React.ElementType
}) {
  return (
    <div className="bg-black/40 border border-copernicus-steel/20 rounded-xl p-4 flex items-start gap-3">
      <Icon size={16} className={accent ? 'text-copernicus-phosphor mt-0.5' : 'text-zinc-500 mt-0.5'} />
      <div className="min-w-0">
        <div className="text-[10px] font-mono uppercase tracking-widest text-zinc-500">{label}</div>
        <div className={`text-lg font-bold truncate ${accent ? 'text-copernicus-phosphor' : 'text-zinc-200'}`}>{value}</div>
      </div>
    </div>
  )
}

/**
 * Command Center — live telemetry for the running session.
 *
 * Reads the model-call ledger (cost per model, daily spend, recent calls) and
 * the in-memory agent telemetry pushed by the main process. Replaced the
 * previous "Not Implemented" placeholder.
 */
export function CommandCenter() {
  const invoke = useIpcError()
  const agentTelemetry = useTelemetryStore(s => s.agentTelemetry)
  const capexTimer = useTelemetryStore(s => s.capexTimer)
  const activeView = useWorkspaceStore(s => s.activeView)

  const [recentCalls, setRecentCalls] = useState<RecentCall[]>([])
  const [costByModel, setCostByModel] = useState<CostByModel[]>([])
  const [dailyCosts, setDailyCosts] = useState<DailyCost[]>([])
  const [allTimeCost, setAllTimeCost] = useState(0)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const [callsRes, byModelRes, dailyRes, costRes] = await Promise.all([
          invoke<any>('ledger:recent-calls', 25),
          invoke<any>('ledger:cost-by-model'),
          invoke<any>('ledger:daily-costs', 14),
          invoke<any>('ledger:all-time-cost'),
        ])
        if (cancelled) return
        setRecentCalls((unwrapIpc<RecentCall[]>(callsRes) as RecentCall[]) ?? [])
        setCostByModel((unwrapIpc<CostByModel[]>(byModelRes) as CostByModel[]) ?? [])
        setDailyCosts((unwrapIpc<DailyCost[]>(dailyRes) as DailyCost[]) ?? [])
        setAllTimeCost(Number(unwrapIpc<number>(costRes) ?? 0))
      } catch {
        // Ledger unavailable (e.g. fresh DB) — the view still renders its shell.
      }
    }
    load()
    const timer = setInterval(load, 5000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [invoke])

  const totalTokens = Object.values(agentTelemetry).reduce(
    (sum, t) => sum + (t.tokensIn || 0) + (t.tokensOut || 0),
    0
  )
  const sessionCost = Object.values(agentTelemetry).reduce((sum, t) => sum + (t.cost || 0), 0)

  return (
    <div
      data-testid="panel-command-center"
      className="flex-1 flex flex-col overflow-y-auto bg-copernicus-bg text-zinc-300 p-6 space-y-6"
    >
      <header>
        <h2 className="text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-800 pb-2 flex items-center gap-2">
          <Activity size={14} className="text-copernicus-phosphor" /> Telemetry
        </h2>
      </header>

      <div className="grid grid-cols-4 gap-4" data-testid="command-center-stats">
        <StatCard label="Session Time" value={capexTimer || '00:00:00'} icon={Clock} />
        <StatCard label="Session Cost" value={`$${sessionCost.toFixed(4)}`} icon={Coins} />
        <StatCard label="Session Tokens" value={totalTokens.toLocaleString()} icon={Hash} />
        <StatCard label="All-Time Cost" value={`$${allTimeCost.toFixed(2)}`} accent icon={TrendingUp} />
      </div>

      <div className="grid grid-cols-2 gap-6">
        <section className="bg-black/40 border border-copernicus-steel/20 rounded-xl p-4">
          <h3 className="text-[10px] font-mono uppercase tracking-widest text-zinc-500 mb-3 flex items-center gap-2">
            <Cpu size={12} /> Cost By Model
          </h3>
          {costByModel.length === 0 ? (
            <p className="text-[11px] text-zinc-600 italic">No model calls recorded yet.</p>
          ) : (
            <table className="w-full text-[11px] font-mono">
              <thead>
                <tr className="text-zinc-600 uppercase tracking-wider text-left">
                  <th className="pb-1 font-normal">Model</th>
                  <th className="pb-1 font-normal text-right">Calls</th>
                  <th className="pb-1 font-normal text-right">Cost</th>
                </tr>
              </thead>
              <tbody>
                {costByModel.map((row, i) => (
                  <tr key={`${row.model_id}-${i}`} className="border-t border-zinc-800/60">
                    <td className="py-1 pr-2 truncate text-zinc-300">{row.model_id ?? row.provider ?? 'unknown'}</td>
                    <td className="py-1 text-right text-zinc-400">{row.call_count ?? 0}</td>
                    <td className="py-1 text-right text-copernicus-phosphor">${Number(row.total_cost ?? 0).toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="bg-black/40 border border-copernicus-steel/20 rounded-xl p-4">
          <h3 className="text-[10px] font-mono uppercase tracking-widest text-zinc-500 mb-3 flex items-center gap-2">
            <TrendingUp size={12} /> Daily Spend (14d)
          </h3>
          {dailyCosts.length === 0 ? (
            <p className="text-[11px] text-zinc-600 italic">No spend recorded yet.</p>
          ) : (
            <ul className="space-y-1">
              {dailyCosts.map((row, i) => (
                <li key={`${row.day}-${i}`} className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-zinc-400">{row.day ?? '—'}</span>
                  <span className="text-zinc-500">{row.total_tokens ?? 0} tok</span>
                  <span className="text-copernicus-phosphor">${Number(row.total_cost ?? 0).toFixed(4)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="bg-black/40 border border-copernicus-steel/20 rounded-xl p-4">
        <h3 className="text-[10px] font-mono uppercase tracking-widest text-zinc-500 mb-3">Recent Model Calls</h3>
        {recentCalls.length === 0 ? (
          <p className="text-[11px] text-zinc-600 italic">No calls yet in this workspace.</p>
        ) : (
          <ul className="space-y-1" data-testid="command-center-recent-calls">
            {recentCalls.map((call, i) => (
              <li
                key={call.id ?? i}
                className="flex items-center justify-between gap-3 text-[11px] font-mono border-t border-zinc-800/60 py-1"
              >
                <span className="truncate text-zinc-300">{call.model_id ?? 'unknown'}</span>
                <span className="text-zinc-500 shrink-0">
                  {call.tokens_in ?? 0}in / {call.tokens_out ?? 0}out
                </span>
                <span className="text-copernicus-phosphor shrink-0">${Number(call.cost_usd ?? 0).toFixed(4)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {activeView === 'command-center' && (
        <span className="sr-only" data-testid="command-center-active">
          command-center
        </span>
      )}
    </div>
  )
}
