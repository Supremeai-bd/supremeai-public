import React, { useState, useMemo, useEffect } from 'react';
import {
  Server,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Activity,
  HardDrive,
  Clock,
  Terminal,
  Search,
  Copy,
  Check,
  Zap,
  Radio,
  Play,
  Wrench,
  KeyRound,
} from 'lucide-react';
import { McpModelRegistryPanel } from './McpModelRegistryPanel';
import { McpTenantsQuotasPanel } from './governance/McpTenantsQuotasPanel';
import { McpTowerService } from '../../types';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { ControlCenterSafetyBar } from './ControlCenterSafetyGateModal';
import TowerIllustration from './TowerIllustration';
import { useI18n } from '../../utils/i18n';
import { DataSourceBadge } from '../common/DataSourceBadge';
import { useAdminCollectionSource } from '../../hooks/useAdminCollectionSource';
import { EXTERNAL_URLS } from '../../config/externalUrls';
import { guardAdminAction } from '../../utils/adminGuard';
import { ADMIN_SUBVIEW_EVENT, consumeAdminSubView } from '../../config/adminSections';

interface AdminMcpTowerViewProps {
  services: McpTowerService[];
  onRebootService: (serviceId: string) => Promise<void> | void;
  onRebootAll: () => Promise<void> | void;
  onProbeCluster: () => Promise<void> | void;
  isProbing?: boolean;
}

export const AdminMcpTowerView: React.FC<AdminMcpTowerViewProps> = ({
  services,
  onRebootService,
  onRebootAll,
  onProbeCluster,
  isProbing = false,
}) => {
  const { t } = useI18n();

  // বাংলা মন্তব্য: MCP Tower-এর সার্ভিস লিস্ট লাইভ সিঙ্ক হয়েছে কি না — ব্যাজ সত্য বলে।
  const dataSource = useAdminCollectionSource(
    'mcpServices',
    'MCP সার্ভিস লিস্ট এখনো লাইভ সিঙ্ক হয়নি — localStorage ক্যাশ/ফলব্যাক দেখানো হচ্ছে।'
  );
  const { mcpTools, mcpToolsProvenance, isLoadingTools, lastToolResult, loadMcpTools, runMcpTool } =
    useControlCenterStore();
  const authUser = useAuthStore((s) => s.authUser);

  const [towerTab, setTowerTab] = useState<'mesh' | 'tools' | 'models' | 'tenants'>(() => {
    const requested = consumeAdminSubView('mcp-tower');
    if (
      requested === 'tools' ||
      requested === 'models' ||
      requested === 'mesh' ||
      requested === 'tenants'
    ) {
      return requested;
    }
    return 'mesh';
  });

  useEffect(() => {
    const onSubView = (e: Event) => {
      const detail = (e as CustomEvent<{ tabId?: string; subViewId?: string }>).detail;
      if (detail?.tabId === 'mcp-tower') {
        if (
          detail.subViewId === 'mesh' ||
          detail.subViewId === 'tools' ||
          detail.subViewId === 'models' ||
          detail.subViewId === 'tenants'
        ) {
          setTowerTab(detail.subViewId);
        }
        consumeAdminSubView('mcp-tower');
      }
    };
    window.addEventListener(ADMIN_SUBVIEW_EVENT, onSubView);
    return () => window.removeEventListener(ADMIN_SUBVIEW_EVENT, onSubView);
  }, []);
  const [toolSearch, setToolSearch] = useState('');
  const [toolCategory, setToolCategory] = useState<string>('all');
  const [selectedToolName, setSelectedToolName] = useState<string>('status');
  const [toolArgsJson, setToolArgsJson] = useState<string>('{}');
  const [toolParseError, setToolParseError] = useState<string | null>(null);

  useEffect(() => {
    if (towerTab === 'tools' && mcpTools.length === 0) {
      void loadMcpTools();
    }
  }, [towerTab, mcpTools.length, loadMcpTools]);

  const filteredMcpTools = useMemo(() => {
    return mcpTools.filter((t) => {
      const matchText =
        t.name.toLowerCase().includes(toolSearch.toLowerCase()) ||
        t.description.toLowerCase().includes(toolSearch.toLowerCase());
      const matchCat = toolCategory === 'all' || t.category === toolCategory;
      return matchText && matchCat;
    });
  }, [mcpTools, toolSearch, toolCategory]);

  const selectedToolDescriptor = useMemo(() => {
    return mcpTools.find((t) => t.name === selectedToolName) || filteredMcpTools[0] || null;
  }, [mcpTools, selectedToolName, filteredMcpTools]);

  const handleInvokeTool = async () => {
    if (!selectedToolDescriptor) return;
    try {
      const parsedArgs = toolArgsJson.trim() ? JSON.parse(toolArgsJson) : {};
      setToolParseError(null);
      const isMutating =
        !selectedToolDescriptor.readOnlyHint || selectedToolDescriptor.destructiveHint;
      await runMcpTool(selectedToolDescriptor.name, parsedArgs, isMutating, authUser?.email);
    } catch (err: unknown) {
      setToolParseError(err instanceof Error ? err.message : 'Invalid JSON arguments');
    }
  };

  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<
    'all' | 'core' | 'ai' | 'integration' | 'telemetry'
  >('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'issues' | 'healthy'>('all');

  // Selected Service for Error Log Modal
  const [selectedServiceForLogs, setSelectedServiceForLogs] = useState<McpTowerService | null>(
    null
  );
  const [logLevelFilter, setLogLevelFilter] = useState<'ALL' | 'ERROR' | 'WARN' | 'INFO'>('ALL');
  const [copiedLogId, setCopiedLogId] = useState<string | null>(null);
  const [rebootingId, setRebootingId] = useState<string | null>(null);

  // Sync selected service if services array updates
  const activeSelectedService = useMemo(() => {
    if (!selectedServiceForLogs) return null;
    return services.find((s) => s.id === selectedServiceForLogs.id) || selectedServiceForLogs;
  }, [selectedServiceForLogs, services]);

  // Aggregate Metrics
  const total = services.length;
  const healthyCount = services.filter((s) => s.status === 'healthy').length;
  const degradedCount = services.filter((s) => s.status === 'degraded').length;
  const unhealthyCount = services.filter((s) => s.status === 'unhealthy').length;
  const issuesCount = degradedCount + unhealthyCount;
  const healthScore = total > 0 ? Math.round((healthyCount / total) * 100) : 100;

  const avgLatency =
    total > 0 ? Math.round(services.reduce((acc, s) => acc + s.latencyMs, 0) / total) : 0;
  // বাংলা মন্তব্য: শুধু যেসব সার্ভিস আসলেই মেমরি রিপোর্ট করে সেগুলো যোগ হয়; কেউ না করলে "—"
  const measuredMemory = services.filter((s) => typeof s.memoryMb === 'number');
  const totalMemory = measuredMemory.reduce((acc, s) => acc + (s.memoryMb ?? 0), 0);
  const totalErrors = services.reduce((acc, s) => acc + s.errorCount, 0);

  // Filtered Services
  const filteredServices = useMemo(() => {
    return services.filter((s) => {
      const matchesSearch =
        s.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        s.displayName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        String(s.port).includes(searchTerm) ||
        s.endpoint.toLowerCase().includes(searchTerm.toLowerCase());

      const matchesCategory = categoryFilter === 'all' || s.category === categoryFilter;

      const matchesStatus =
        statusFilter === 'all'
          ? true
          : statusFilter === 'issues'
            ? s.status === 'unhealthy' || s.status === 'degraded'
            : s.status === 'healthy';

      return matchesSearch && matchesCategory && matchesStatus;
    });
  }, [services, searchTerm, categoryFilter, statusFilter]);

  const handleTriggerReboot = (serviceId: string) => {
    guardAdminAction({
      title: `সার্ভিস রিবুট: ${serviceId}`,
      description: 'রিবুটের সময় এই সার্ভিসের চলমান কাজ থেমে যেতে পারে।',
      impactSummary: `service=${serviceId}`,
      riskLevel: 'high',
      run: async () => {
        setRebootingId(serviceId);
        try {
          await onRebootService(serviceId);
        } finally {
          setTimeout(() => setRebootingId(null), 800);
        }
      },
    });
  };

  const handleCopyStackTrace = (text: string, logId: string) => {
    void navigator.clipboard.writeText(text).catch(() => {});
    setCopiedLogId(logId);
    setTimeout(() => setCopiedLogId(null), 2000);
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-50 dark:bg-[#131314]">
      {/* Top Banner & Control Header */}
      <div className="relative overflow-hidden px-6 py-5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1a1a1c] shrink-0">
        <div className="absolute right-0 top-0 h-full w-96 pointer-events-none opacity-20 dark:opacity-30 overflow-hidden hidden md:block">
          <TowerIllustration className="w-full h-full object-cover -mr-12" />
        </div>
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-purple-600 flex items-center justify-center text-white shadow-sm">
                <Radio className="w-5 h-5 animate-pulse" />
              </div>
              <div>
                <div className="flex items-center gap-2.5">
                  <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 font-sans">
                    {t.mtPageTitle}
                  </h1>
                  <DataSourceBadge
                    source={dataSource.source}
                    reason={dataSource.reason}
                    ageMs={dataSource.ageMs}
                  />
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wider ${
                      issuesCount > 0
                        ? 'bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800'
                        : 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                    }`}
                  >
                    {issuesCount > 0
                      ? `${issuesCount} Issue${issuesCount > 1 ? 's' : ''} Detected`
                      : 'All Systems Operational'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Real-time microservice orchestration, live MCP JSON-RPC tool caller (
                  <span className="font-mono text-slate-700 dark:text-slate-300">
                    {EXTERNAL_URLS.mcpTowerUrl.replace(/^https?:\/\//, '')}
                  </span>
                  ), and daemon reboot controls for{' '}
                  <span className="font-mono text-slate-700 dark:text-slate-300">
                    Supremeai-bd/supremeai
                  </span>
                  .
                </p>
              </div>
            </div>
          </div>

          {/* Quick Action Cluster Buttons & Tab Switcher */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setTowerTab('mesh')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  towerTab === 'mesh'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Server className="w-3.5 h-3.5" />
                <span>{t.mtServiceMesh}</span>
              </button>
              <button
                type="button"
                onClick={() => setTowerTab('tools')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  towerTab === 'tools'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>Live MCP Tools ({mcpTools.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setTowerTab('models')}
                data-testid="mcp-tower-tab-models"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  towerTab === 'models'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>AI Model Registry</span>
              </button>
              <button
                type="button"
                onClick={() => setTowerTab('tenants')}
                data-testid="mcp-tower-tab-tenants"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  towerTab === 'tenants'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>Tenants &amp; Quotas</span>
              </button>
            </div>

            <button
              type="button"
              onClick={towerTab === 'tools' ? () => loadMcpTools(true) : onProbeCluster}
              disabled={towerTab === 'tools' ? isLoadingTools : isProbing}
              className="flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/80 transition-colors cursor-pointer shadow-xs disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${(towerTab === 'tools' ? isLoadingTools : isProbing) ? 'animate-spin text-blue-500' : ''}`}
              />
              <span>
                {towerTab === 'tools'
                  ? isLoadingTools
                    ? 'Discovering...'
                    : 'Discover MCP Tools'
                  : isProbing
                    ? 'Probing Mesh...'
                    : 'Probe Cluster Health'}
              </span>
            </button>

            {towerTab === 'mesh' && issuesCount > 0 && (
              <button
                type="button"
                onClick={() =>
                  guardAdminAction({
                    title: 'সব দুর্বল সার্ভিস রিবুট',
                    description: 'unhealthy/degraded সব সার্ভিস একসাথে রিস্টার্ট হবে।',
                    impactSummary: 'scope=all degraded MCP services',
                    riskLevel: 'critical',
                    run: onRebootAll,
                  })
                }
                className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-sm transition-all cursor-pointer active:scale-98 animate-pulse hover:animate-none whitespace-nowrap shrink-0"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>Reboot All Unhealthy Services ({issuesCount})</span>
              </button>
            )}
          </div>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mt-5">
          {/* Health Score */}
          <div className="p-3 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px] font-medium">
              <span>{t.mtClusterHealth}</span>
              <Activity className="w-3.5 h-3.5 text-blue-500" />
            </div>
            <div className="text-xl font-bold font-mono tracking-tight mt-1 text-slate-900 dark:text-slate-100 tabular-nums">
              {healthScore}%
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {healthyCount} of {total} operational
            </div>
          </div>

          {/* Healthy */}
          <div className="p-3 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px] font-medium">
              <span>{t.mtHealthy}</span>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            </div>
            <div className="text-xl font-bold font-mono tracking-tight mt-1 text-emerald-600 dark:text-emerald-400 tabular-nums">
              {healthyCount}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">{t.mtStandardPool}</div>
          </div>

          {/* Degraded */}
          <div className="p-3 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px] font-medium">
              <span>{t.mtDegraded}</span>
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
            </div>
            <div className="text-xl font-bold font-mono tracking-tight mt-1 text-amber-600 dark:text-amber-400 tabular-nums">
              {degradedCount}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">{t.mtPoolBackpressure}</div>
          </div>

          {/* Unhealthy / Down */}
          <div className="p-3 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px] font-medium">
              <span>{t.mtUnhealthyDown}</span>
              <XCircle className="w-3.5 h-3.5 text-rose-500" />
            </div>
            <div className="text-xl font-bold font-mono tracking-tight mt-1 text-rose-600 dark:text-rose-400 tabular-nums">
              {unhealthyCount}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">{t.mtRequiresReboot}</div>
          </div>

          {/* Avg Latency */}
          <div className="p-3 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px] font-medium">
              <span>{t.mtAvgMeshLatency}</span>
              <Clock className="w-3.5 h-3.5 text-indigo-500" />
            </div>
            <div className="text-xl font-bold font-mono tracking-tight mt-1 text-slate-900 dark:text-slate-100 tabular-nums">
              {avgLatency} <span className="text-xs font-normal text-slate-500">ms</span>
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">{t.mtInterServicePing}</div>
          </div>

          {/* Memory Consumption */}
          <div className="p-3 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px] font-medium">
              <span>{t.mtClusterMemory}</span>
              <HardDrive className="w-3.5 h-3.5 text-purple-500" />
            </div>
            <div className="text-xl font-bold font-mono tracking-tight mt-1 text-slate-900 dark:text-slate-100 tabular-nums">
              {measuredMemory.length > 0 ? (
                <>
                  {(totalMemory / 1024).toFixed(2)}{' '}
                  <span className="text-xs font-normal text-slate-500">GB</span>
                </>
              ) : (
                <span title="Remote services do not report memory to the edge">—</span>
              )}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">{totalErrors} alert traces</div>
          </div>
        </div>
      </div>

      {towerTab === 'tenants' ? (
        <div className="flex-1 overflow-y-auto px-6 py-4">
          <McpTenantsQuotasPanel />
        </div>
      ) : towerTab === 'models' ? (
        <McpModelRegistryPanel />
      ) : towerTab === 'tools' ? (
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          <ControlCenterSafetyBar
            provenance={mcpToolsProvenance}
            subtitle={`${mcpTools.length} live MCP tools discovered via JSON-RPC tools/list`}
          />
          {/* বাংলা মন্তব্য: Role Tool Access প্যানেল এখান থেকে সরানো — একই tool_access_policy
              সম্পাদনার একমাত্র UI এখন AdminToolAccessView (SSOT)। */}

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              1-Click Diagnostics:
            </span>
            {[
              { name: 'status', args: '{}' },
              { name: 'system_health', args: '{}' },
              { name: 'system_parity_audit', args: '{}' },
              { name: 'agent_status', args: '{}' },
              { name: 'bridge_work', args: '{"action":"list"}' },
            ].map((preset) => (
              <button
                key={preset.name}
                type="button"
                onClick={() => {
                  setSelectedToolName(preset.name);
                  setToolArgsJson(preset.args);
                  setToolParseError(null);
                  try {
                    const parsedPreset = JSON.parse(preset.args) as Record<string, unknown>;
                    void runMcpTool(preset.name, parsedPreset, false, authUser?.email);
                  } catch (err: unknown) {
                    setToolParseError(
                      err instanceof Error ? err.message : 'Invalid preset JSON arguments'
                    );
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-blue-500 text-xs font-mono text-slate-700 dark:text-slate-200 cursor-pointer transition-colors"
              >
                <Play className="w-3 h-3 text-emerald-500" />
                <span>{preset.name}</span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Tool Catalog List */}
            <div className="lg:col-span-5 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 flex flex-col overflow-hidden max-h-[540px]">
              <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={toolSearch}
                    onChange={(e) => setToolSearch(e.target.value)}
                    placeholder={t.mtToolsPlaceholder}
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  {[
                    'all',
                    'system',
                    'memory',
                    'bridge',
                    'devtools',
                    'qdrant',
                    'compute',
                    'notifications',
                    'github',
                  ].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setToolCategory(cat)}
                      className={`px-2 py-0.5 rounded text-[11px] font-medium capitalize whitespace-nowrap shrink-0 cursor-pointer ${
                        toolCategory === cat
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                {isLoadingTools && mcpTools.length === 0 ? (
                  <div className="p-4 space-y-2">
                    {[1, 2, 3, 4].map((i) => (
                      <div
                        key={i}
                        className="h-10 rounded bg-slate-100 dark:bg-slate-800 animate-pulse"
                      />
                    ))}
                  </div>
                ) : filteredMcpTools.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">{t.mtNoToolsMatch}</div>
                ) : (
                  filteredMcpTools.map((tool) => {
                    const selected = selectedToolDescriptor?.name === tool.name;
                    const isMutating = !tool.readOnlyHint || tool.destructiveHint;
                    return (
                      <button
                        key={tool.name}
                        type="button"
                        onClick={() => {
                          setSelectedToolName(tool.name);
                          setToolParseError(null);
                        }}
                        className={`w-full text-left p-3 transition-colors cursor-pointer space-y-0.5 ${
                          selected
                            ? 'bg-blue-50/70 dark:bg-blue-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                            {tool.name}
                          </span>
                          <span
                            className={`text-[10px] font-medium whitespace-nowrap shrink-0 ${
                              isMutating
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {isMutating ? 'Guarded Write' : 'Read-Only'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                          {tool.description}
                        </p>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Tool Invoker & Live Output */}
            <div className="lg:col-span-7 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 p-4 space-y-4">
              {selectedToolDescriptor ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                    <div>
                      <div className="text-sm font-mono font-bold text-slate-900 dark:text-white">
                        {selectedToolDescriptor.name}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {selectedToolDescriptor.description}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                      Category: {selectedToolDescriptor.category}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.mtJsonPayload}
                    </label>
                    <textarea
                      rows={5}
                      value={toolArgsJson}
                      onChange={(e) => setToolArgsJson(e.target.value)}
                      className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs focus:outline-none focus:border-blue-500"
                    />
                    {toolParseError && (
                      <p className="text-xs text-rose-600 dark:text-rose-400 font-mono">
                        {toolParseError}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {!selectedToolDescriptor.readOnlyHint ||
                      selectedToolDescriptor.destructiveHint
                        ? 'Mutating invocation routes through active 3-Tier Safety Gate.'
                        : 'Read-only inspection dispatches directly to MCP Tower.'}
                    </span>
                    <button
                      type="button"
                      onClick={handleInvokeTool}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg theme-btn-primary text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{t.mtExecuteCall}</span>
                    </button>
                  </div>

                  {lastToolResult && (
                    <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                          Response: {lastToolResult.toolName}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {lastToolResult.provenance} · {lastToolResult.latencyMs}ms
                          {lastToolResult.dryRun ? ' · DRY-RUN' : ''}
                        </span>
                      </div>
                      <pre className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 font-mono text-[11px] overflow-x-auto max-h-60 whitespace-pre-wrap">
                        {lastToolResult.error
                          ? `Error: ${lastToolResult.error}`
                          : JSON.stringify(lastToolResult.output, null, 2)}
                      </pre>
                    </div>
                  )}
                </>
              ) : (
                <div className="p-8 text-center text-xs text-slate-500">{t.mtSelectToolHint}</div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Filter and Search Bar */}
          <div className="px-6 py-3 border-b border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40 flex flex-col md:flex-row items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 w-full md:w-auto">
              {/* Search Input */}
              <div className="relative flex-1 md:w-72">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={t.mtServicesPlaceholder}
                  className="w-full pl-9 pr-3 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>

              {/* Status Filter */}
              <div className="flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200 dark:border-slate-700 text-xs">
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                    statusFilter === 'all'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  All ({services.length})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('issues')}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors flex items-center gap-1 ${
                    statusFilter === 'issues'
                      ? 'bg-rose-500 text-white shadow-xs'
                      : 'text-rose-600 dark:text-rose-400 hover:text-rose-700'
                  }`}
                >
                  <span>{t.mtIssues}</span>
                  {issuesCount > 0 && (
                    <span className="w-4 h-4 rounded-full bg-white text-rose-600 text-[10px] font-bold flex items-center justify-center">
                      {issuesCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('healthy')}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                    statusFilter === 'healthy'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Healthy ({healthyCount})
                </button>
              </div>
            </div>

            {/* Category Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto w-full md:w-auto pb-1 md:pb-0 text-xs text-slate-600 dark:text-slate-400">
              <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mr-1 hidden sm:inline">
                {t.mtCategoryLabel}
              </span>
              {(['all', 'core', 'ai', 'integration', 'telemetry'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors capitalize ${
                    categoryFilter === cat
                      ? 'bg-blue-600 text-white font-semibold'
                      : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {cat === 'ai' ? 'AI / MCP' : cat}
                </button>
              ))}
            </div>
          </div>

          {/* Services Table Matrix */}
          <div className="flex-1 overflow-y-auto px-6 py-4">
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#1a1a1c] overflow-hidden shadow-xs">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400 text-[11px] font-semibold uppercase tracking-wider">
                    <th className="py-3 px-4">{t.mtServicePort}</th>
                    <th className="py-3 px-4">{t.mtStatusHealth}</th>
                    <th className="py-3 px-4">{t.mtLatency}</th>
                    <th className="py-3 px-4">{t.mtCpuMemory}</th>
                    <th className="py-3 px-4">{t.mtUptime}</th>
                    <th className="py-3 px-4">{t.mtLastCheck}</th>
                    <th className="py-3 px-4 text-right">{t.commonActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredServices.map((service) => {
                    const isRebooting =
                      service.status === 'rebooting' || rebootingId === service.id;
                    const isUnhealthy = service.status === 'unhealthy';
                    const isDegraded = service.status === 'degraded';

                    return (
                      <tr
                        key={service.id}
                        className={`transition-colors hover:bg-slate-50/90 dark:hover:bg-slate-800/40 ${
                          isUnhealthy
                            ? 'bg-rose-50/40 dark:bg-rose-950/20'
                            : isDegraded
                              ? 'bg-amber-50/40 dark:bg-amber-950/20'
                              : ''
                        }`}
                      >
                        {/* Service Name & Category */}
                        <td className="py-3.5 px-4">
                          <div className="flex items-start gap-2.5">
                            <div
                              className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                                isUnhealthy
                                  ? 'bg-rose-500 animate-ping'
                                  : isDegraded
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-500'
                              }`}
                            />
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                                <span>{service.displayName}</span>
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                                  :{service.port}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono flex items-center gap-1.5 mt-0.5">
                                <span>{service.name}</span>
                                <span>·</span>
                                <span className="uppercase text-[10px] font-sans text-slate-400 font-medium">
                                  {service.version}
                                </span>
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* Status Badge */}
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {isRebooting ? (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                              <RefreshCw className="w-3 h-3 animate-spin text-blue-500" />
                              <span>{t.mtRebooting}</span>
                            </div>
                          ) : isUnhealthy ? (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800">
                              <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                              <span>{t.mtUnhealthyOom}</span>
                            </div>
                          ) : isDegraded ? (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-100 dark:bg-amber-950/80 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                              <span>{t.mtDegraded}</span>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                              <span>{t.mtHealthy}</span>
                            </div>
                          )}
                        </td>

                        {/* Latency */}
                        <td className="py-3.5 px-4 whitespace-nowrap font-mono">
                          <div className="flex items-center gap-2">
                            <span
                              className={`font-semibold tabular-nums ${
                                service.latencyMs > 1000
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : service.latencyMs > 150
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {service.latencyMs} ms
                            </span>
                            <div className="w-12 h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                              <div
                                className={`h-full ${
                                  service.latencyMs > 1000
                                    ? 'bg-rose-500'
                                    : service.latencyMs > 150
                                      ? 'bg-amber-500'
                                      : 'bg-emerald-500'
                                }`}
                                style={{
                                  width: `${Math.min(100, Math.max(10, service.latencyMs / 40))}%`,
                                }}
                              />
                            </div>
                          </div>
                        </td>

                        {/* CPU & Memory */}
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 text-[11px]">
                              <span className="text-slate-400 w-7">CPU</span>
                              <span
                                className={`font-mono font-medium tabular-nums ${
                                  (service.cpuPercent ?? 0) > 80
                                    ? 'text-rose-600 dark:text-rose-400 font-bold'
                                    : 'text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {service.cpuPercent === null ? '—' : `${service.cpuPercent}%`}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 text-[11px]">
                              <span className="text-slate-400 w-7">RAM</span>
                              <span
                                className={`font-mono font-medium tabular-nums ${
                                  (service.memoryMb ?? 0) > 1500
                                    ? 'text-rose-600 dark:text-rose-400 font-bold'
                                    : 'text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {service.memoryMb === null ? '—' : `${service.memoryMb} MB`}
                              </span>
                            </div>
                          </div>
                        </td>

                        {/* Uptime */}
                        <td className="py-3.5 px-4 whitespace-nowrap font-mono text-slate-700 dark:text-slate-300">
                          {service.uptime}
                        </td>

                        {/* Last Check */}
                        <td className="py-3.5 px-4 whitespace-nowrap text-slate-500 text-[11px]">
                          {service.lastChecked}
                        </td>

                        {/* Action Controls */}
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            {/* Error Logs Button */}
                            <button
                              type="button"
                              onClick={() => setSelectedServiceForLogs(service)}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer flex items-center gap-1.5 ${
                                service.errorCount > 0
                                  ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-100'
                                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/80'
                              }`}
                            >
                              <Terminal className="w-3.5 h-3.5" />
                              <span>{t.mtLogs}</span>
                              {service.errorCount > 0 && (
                                <span className="px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-bold">
                                  {service.errorCount}
                                </span>
                              )}
                            </button>

                            {/* Reboot Service Button */}
                            <button
                              type="button"
                              onClick={() => handleTriggerReboot(service.id)}
                              disabled={isRebooting}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 shadow-xs disabled:opacity-60 ${
                                isUnhealthy
                                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                                  : isDegraded
                                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                    : 'border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${isRebooting ? 'animate-spin' : ''}`}
                              />
                              <span>{isRebooting ? 'Rebooting...' : 'Reboot'}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {filteredServices.length === 0 && (
                <div className="py-12 text-center text-slate-500">
                  <Server className="w-8 h-8 mx-auto text-slate-400 mb-2 opacity-50" />
                  <p className="text-sm font-medium">{t.mtNoServicesMatch}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchTerm('');
                      setCategoryFilter('all');
                      setStatusFilter('all');
                    }}
                    className="mt-2 text-xs text-blue-600 hover:underline cursor-pointer"
                  >
                    {t.mtResetFilters}
                  </button>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Error Log & Diagnostic Drawer / Modal */}
      {activeSelectedService && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white dark:bg-[#18181b] border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0 bg-slate-50/50 dark:bg-slate-900/40">
              <div className="flex items-center gap-3">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center text-white ${
                    activeSelectedService.status === 'unhealthy'
                      ? 'bg-rose-600'
                      : activeSelectedService.status === 'degraded'
                        ? 'bg-amber-600'
                        : 'bg-blue-600'
                  }`}
                >
                  <Terminal className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">
                      {activeSelectedService.displayName}
                    </h3>
                    <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                      port :{activeSelectedService.port}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-mono mt-0.5">
                    {activeSelectedService.name} · Endpoint: {activeSelectedService.endpoint}
                  </p>
                </div>
              </div>

              {/* Close Button */}
              <button
                type="button"
                onClick={() => setSelectedServiceForLogs(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Subheader & Actions */}
            <div className="px-6 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/30 dark:bg-slate-900/20 flex flex-wrap items-center justify-between gap-3 shrink-0">
              {/* Log Level Filters */}
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-slate-400 text-[11px] font-medium mr-1">
                  {t.mtFilterLabel}
                </span>
                {(['ALL', 'ERROR', 'WARN', 'INFO'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setLogLevelFilter(lvl)}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                      logLevelFilter === lvl
                        ? lvl === 'ERROR'
                          ? 'bg-rose-600 text-white'
                          : lvl === 'WARN'
                            ? 'bg-amber-600 text-white'
                            : lvl === 'INFO'
                              ? 'bg-blue-600 text-white'
                              : 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>

              {/* Reboot directly from Modal */}
              <button
                type="button"
                onClick={() => handleTriggerReboot(activeSelectedService.id)}
                disabled={
                  activeSelectedService.status === 'rebooting' ||
                  rebootingId === activeSelectedService.id
                }
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-xs cursor-pointer transition-all disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    activeSelectedService.status === 'rebooting' ||
                    rebootingId === activeSelectedService.id
                      ? 'animate-spin'
                      : ''
                  }`}
                />
                <span>
                  {activeSelectedService.status === 'rebooting' ||
                  rebootingId === activeSelectedService.id
                    ? 'Rebooting Daemon...'
                    : 'Reboot & Clear Errors'}
                </span>
              </button>
            </div>

            {/* Log List View */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4 font-mono text-xs bg-slate-950 text-slate-200">
              {activeSelectedService.logs
                .filter((log) => logLevelFilter === 'ALL' || log.level === logLevelFilter)
                .map((log) => {
                  const isError = log.level === 'ERROR';
                  const isWarn = log.level === 'WARN';

                  return (
                    <div
                      key={log.id}
                      className={`p-3.5 rounded-lg border transition-colors ${
                        isError
                          ? 'bg-rose-950/40 border-rose-900/60 text-rose-200'
                          : isWarn
                            ? 'bg-amber-950/40 border-amber-900/60 text-amber-200'
                            : 'bg-slate-900/60 border-slate-800 text-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 mb-1.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wider ${
                              isError
                                ? 'bg-rose-600 text-white'
                                : isWarn
                                  ? 'bg-amber-600 text-white'
                                  : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            {log.level}
                          </span>
                          <span className="text-slate-400 text-[11px]">{log.timestamp}</span>
                        </div>

                        {log.stackTrace && (
                          <button
                            type="button"
                            onClick={() => handleCopyStackTrace(log.stackTrace!, log.id)}
                            className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-white cursor-pointer px-2 py-0.5 rounded bg-slate-800/80 hover:bg-slate-800"
                          >
                            {copiedLogId === log.id ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span className="text-emerald-400">{t.mtCopied}</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>{t.mtCopyTrace}</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      <div className="font-medium text-[12px]">{log.message}</div>

                      {log.details && (
                        <div className="mt-1 text-slate-400 text-[11px]">{log.details}</div>
                      )}

                      {log.stackTrace && (
                        <div className="mt-3 p-3 rounded bg-black/70 border border-rose-900/50 text-[11px] text-rose-300/90 overflow-x-auto whitespace-pre">
                          {log.stackTrace}
                        </div>
                      )}
                    </div>
                  );
                })}

              {activeSelectedService.logs.length === 0 && (
                <div className="py-8 text-center text-slate-500">
                  <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-500 mb-2 opacity-60" />
                  <p>{t.mtNoLogEvents}</p>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between text-xs text-slate-500 shrink-0">
              <div>
                Service:{' '}
                <span className="font-mono text-slate-700 dark:text-slate-300">
                  {activeSelectedService.id}
                </span>{' '}
                · Port:{' '}
                <span className="font-mono text-slate-700 dark:text-slate-300">
                  :{activeSelectedService.port}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedServiceForLogs(null)}
                className="px-4 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium cursor-pointer"
              >
                {t.mtCloseLogs}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
