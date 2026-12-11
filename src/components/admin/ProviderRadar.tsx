import React, { useEffect, useState } from 'react';
import { Cpu } from 'lucide-react';
import { apiKeyService } from '../../services/apiKeyService';
import { GatewayProviderLatency } from '../../types';
import { useI18n } from '../../utils/i18n';
import { AdminVizTooltipCard } from './AdminChartTooltip';

export const ProviderRadar: React.FC = () => {
  const { t } = useI18n();
  const [providers, setProviders] = useState<GatewayProviderLatency[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [muted, setMuted] = useState<Record<string, boolean>>({});
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await apiKeyService.fetchGatewayProviderLatencies();
        if (active && Array.isArray(res?.list)) {
          setProviders(res.list);
        }
      } catch {
        if (active) setProviders([]);
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const toggleMute = (key: string) => {
    setMuted((m) => ({ ...m, [key]: !m[key] }));
  };

  return (
    <div className="theme-admin-card border rounded-2xl p-5 space-y-4">
      <div className="flex items-center justify-between border-b border-[var(--theme-admin-border)] pb-3">
        <div className="flex items-center gap-2">
          <Cpu className="w-5 h-5 theme-accent-text" />
          <h3 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
            {t.providerRadarTitle}
          </h3>
        </div>
        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
          {t.providerRadarBadge}
        </span>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-28 rounded-xl border theme-admin-subtle animate-pulse" />
          ))}
        </div>
      ) : providers.length === 0 ? (
        <div className="p-6 rounded-xl border border-dashed border-[var(--theme-admin-border)] text-center text-xs text-slate-500 dark:text-slate-400">
          {t.loadingLabel === 'Loading...'
            ? 'No provider telemetry samples available yet.'
            : t.loadingLabel}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
          {providers.map((p) => {
            const key = p.provider || p.displayName;
            const isMuted = !!muted[key];
            const isUnmeasured =
              p.provenance === 'unmeasured' ||
              ((p.sampleCount ?? 0) === 0 && Math.round(p.avgLatencyMs) === 0);
            const isHighLatency = !isUnmeasured && (p.avgLatencyMs > 500 || p.status !== 'healthy');
            const isHovered = hoveredKey === key;
            const dotHex =
              isMuted || isUnmeasured ? '#64748b' : isHighLatency ? '#f59e0b' : '#10b981';
            const statusColor =
              isMuted || isUnmeasured
                ? 'text-slate-500 dark:text-slate-400'
                : isHighLatency
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400';
            const borderColor =
              isMuted || isUnmeasured
                ? 'theme-admin-subtle'
                : isHighLatency
                  ? 'border-amber-500/40 bg-amber-500/5'
                  : 'border-emerald-500/40 bg-emerald-500/5';

            return (
              <div
                key={key}
                onMouseEnter={() => setHoveredKey(key)}
                onMouseLeave={() => setHoveredKey(null)}
                onFocus={() => setHoveredKey(key)}
                onBlur={() => setHoveredKey(null)}
                className={`relative rounded-xl border p-3.5 flex flex-col justify-between transition-all ${borderColor}`}
              >
                {isHovered && (
                  <div className="absolute left-1/2 -translate-x-1/2 bottom-full mb-2 z-40">
                    <AdminVizTooltipCard
                      title={p.displayName || p.provider}
                      subtitle={`Provider route · ${isMuted ? 'Muted' : isUnmeasured ? 'Unmeasured' : p.status}`}
                      rows={[
                        {
                          label: 'Avg Latency',
                          value: isUnmeasured ? 'Unmeasured' : `${Math.round(p.avgLatencyMs)} ms`,
                          color: dotHex,
                        },
                        {
                          label: 'Success Rate',
                          // বাংলা মন্তব্য: `Number(null)` = 0, তাই null-কে সোজা ফরম্যাট করা
                          // হলে "0.0%" দেখাত — মিথ্যা দাবি। অজানা থাকলে সেটাই বলা হয়।
                          value: isUnmeasured
                            ? '0 samples'
                            : typeof p.successRate === 'number'
                              ? `${p.successRate.toFixed(1)}%`
                              : 'Not measured',
                          color: dotHex,
                        },
                      ]}
                      hint={
                        isMuted ? 'Click button to unmute provider' : 'Click button to mute route'
                      }
                    />
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-white">
                    <span className="truncate">{p.displayName || p.provider}</span>
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isMuted || isUnmeasured
                          ? 'bg-slate-500'
                          : isHighLatency
                            ? 'bg-amber-500 animate-pulse'
                            : 'bg-emerald-500'
                      }`}
                    />
                  </div>

                  <div className={`text-2xl font-black font-mono mt-2 ${statusColor}`}>
                    {isUnmeasured ? '—' : Math.round(p.avgLatencyMs)}
                    {!isUnmeasured && (
                      <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1">
                        ms
                      </span>
                    )}
                  </div>

                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                    {isUnmeasured ? (
                      <span>Unmeasured (0 samples)</span>
                    ) : (
                      <>
                        Success:{' '}
                        <span className="text-slate-900 dark:text-white font-semibold">
                          {/* বাংলা মন্তব্য: অজানা success rate "0.0%" হিসেবে দেখানো হয় না */}
                          {typeof p.successRate === 'number'
                            ? `${p.successRate.toFixed(1)}%`
                            : 'not measured'}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="mt-3 pt-2 border-t border-[var(--theme-admin-border)]">
                  <button
                    type="button"
                    onClick={() => toggleMute(key)}
                    className={`w-full py-1 px-2 rounded-lg text-[10px] font-bold font-mono transition-colors cursor-pointer ${
                      isMuted
                        ? 'theme-admin-subtle border hover:border-[var(--theme-accent)]'
                        : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/40 hover:bg-rose-500/25'
                    }`}
                  >
                    {isMuted ? t.unmuteProviderBtn : t.muteProviderBtn}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default ProviderRadar;
