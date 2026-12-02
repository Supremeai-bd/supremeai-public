import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Trash2,
  RefreshCw,
  Database,
  Clock,
  Sparkles,
  Archive,
  Play,
} from 'lucide-react';
import { adminDbGovernanceService, type GovernanceStorageSource } from '../../../services/adminDbGovernanceService';
import type {
  AiDecisionCandidateItem,
  AiVerifiedMemoryItem,
  ImprovementProposalItem,
  StorageAndCronOverview,
} from '../../../types/adminDbGovernance';
import { guardAdminAction, adminWriteErrorMessage } from '../../../utils/adminGuard';
import { toast } from '../../../stores/useToastStore';

interface AiDecisionsAndEvolutionPanelProps {
  mode: 'decisions' | 'evolution';
}

// বাংলা মন্তব্য: P0 গভর্ন্যান্স প্যানেল — (১) Rule 13/14 AI Decision Candidates রিভিউ ও Verified Memories
// প্রমোশন/রিভোকেশন এবং (২) Self-Evolution Proposals, Storage Bloat প্রুনিং ও pg_cron নিয়ন্ত্রণ।
export const AiDecisionsAndEvolutionPanel: React.FC<AiDecisionsAndEvolutionPanelProps> = ({
  mode,
}) => {
  const [loading, setLoading] = useState(false);
  const [storage, setStorage] = useState<GovernanceStorageSource>('memory');

  // Decisions state
  const [statusFilter, setStatusFilter] = useState<string>('pending_verification');
  const [candidates, setCandidates] = useState<AiDecisionCandidateItem[]>([]);
  const [verifiedMemories, setVerifiedMemories] = useState<AiVerifiedMemoryItem[]>([]);

  // Evolution & storage state
  const [proposalFilter, setProposalFilter] = useState<string>('PROPOSED');
  const [overview, setOverview] = useState<StorageAndCronOverview | null>(null);
  const [proposals, setProposals] = useState<ImprovementProposalItem[]>([]);
  const [retentionDays, setRetentionDays] = useState<number>(7);
  const [editingCronSchedule, setEditingCronSchedule] = useState<Record<number, string>>({});

  const loadDecisions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminDbGovernanceService.fetchDecisions(
        statusFilter === 'all' ? undefined : statusFilter
      );
      setStorage(res.storage);
      setCandidates(res.candidates || []);
      setVerifiedMemories(res.verifiedMemories || []);
    } catch (err) {
      toast.error('AI Decisions', adminWriteErrorMessage(err, 'ডেটা লোড করা যায়নি।'));
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  const loadEvolution = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminDbGovernanceService.fetchEvolutionAndStorage(
        proposalFilter === 'ALL' ? undefined : proposalFilter
      );
      setStorage(res.storage);
      setOverview(res.overview);
      setProposals(res.proposals || []);
    } catch (err) {
      toast.error('Evolution & Storage', adminWriteErrorMessage(err, 'ডেটা লোড করা যায়নি।'));
    } finally {
      setLoading(false);
    }
  }, [proposalFilter]);

  useEffect(() => {
    if (mode === 'decisions') {
      void loadDecisions();
    } else {
      void loadEvolution();
    }
  }, [mode, loadDecisions, loadEvolution]);

  const handlePromote = (cand: AiDecisionCandidateItem) => {
    guardAdminAction({
      title: `Promote Decision Candidate #${cand.id}`,
      description: 'ক্যান্ডিডেটটি যাচাইকৃত রানটাইম জ্ঞানভাণ্ডারে (ai_verified_memories) প্রমোট হবে।',
      impactSummary: `candidate_id=${cand.id}\nagent=${cand.agent}\ndecision=${cand.decision}`,
      riskLevel: 'medium',
      run: async () => {
        await adminDbGovernanceService.promoteDecisionCandidate(cand.id, cand.task_type);
        toast.success('Promoted', `Candidate #${cand.id} promoted to ai_verified_memories.`);
        await loadDecisions();
      },
    });
  };

  const handleReject = (cand: AiDecisionCandidateItem) => {
    guardAdminAction({
      title: `Reject Decision Candidate #${cand.id}`,
      description: 'ক্যান্ডিডেটটি rejected (trash audit tombstone) হিসেবে চিহ্নিত হবে।',
      impactSummary: `candidate_id=${cand.id}\ndecision=${cand.decision}`,
      riskLevel: 'medium',
      run: async () => {
        await adminDbGovernanceService.rejectDecisionCandidate(cand.id, 'Rejected by admin review');
        toast.info('Rejected', `Candidate #${cand.id} rejected.`);
        await loadDecisions();
      },
    });
  };

  const handleRevokeVerified = (mem: AiVerifiedMemoryItem) => {
    guardAdminAction({
      title: `Revoke Verified Memory #${mem.id}`,
      description: 'প্রমোটেড মেমোরিটি ai_verified_memories থেকে স্থায়ীভাবে মুছে ফেলা হবে।',
      impactSummary: `memory_id=${mem.id}\nfamily=${mem.task_family}\ndecision=${mem.decision}`,
      riskLevel: 'high',
      run: async () => {
        await adminDbGovernanceService.revokeVerifiedMemory(mem.id);
        toast.success('Memory Revoked', `Verified memory #${mem.id} removed.`);
        await loadDecisions();
      },
    });
  };

  const handleProposalAction = (
    item: ImprovementProposalItem,
    status: 'APPROVED' | 'REJECTED' | 'ARCHIVED' | 'ROLLED_BACK'
  ) => {
    guardAdminAction({
      title: `Mark Proposal #${item.id} → ${status}`,
      description: `Self-evolution প্রোপোজাল "${item.target}" এর স্ট্যাটাস আপডেট হবে।`,
      impactSummary: `proposal_id=${item.id}\nstatus=${status}`,
      riskLevel: status === 'APPROVED' || status === 'ROLLED_BACK' ? 'high' : 'medium',
      run: async () => {
        await adminDbGovernanceService.updateProposalStatus(item.id, status);
        toast.success('Proposal Updated', `#${item.id} marked ${status}.`);
        await loadEvolution();
      },
    });
  };

  const handleBulkArchiveProposals = () => {
    guardAdminAction({
      title: 'Bulk Archive All Pending Proposals',
      description: 'সব আনরিভিউড PROPOSED রো একসাথে ARCHIVED হিসেবে ক্লিন করা হবে।',
      impactSummary: 'UPDATE improvement_proposals SET status = ARCHIVED WHERE status = PROPOSED',
      riskLevel: 'high',
      run: async () => {
        const res = await adminDbGovernanceService.bulkUpdateProposals('ARCHIVED');
        toast.success('Bulk Archived', `${res.updatedCount} proposal(s) archived.`);
        await loadEvolution();
      },
    });
  };

  const handlePruneStorage = (target: 'evolution_logs' | 'learning_data' | 'ai_memory') => {
    guardAdminAction({
      title: `Prune ${target} (> ${retentionDays} days)`,
      description: `${retentionDays} দিনের পুরোনো রেকর্ড ডাটাবেস RPC দিয়ে মুছে ফেলা হবে।`,
      impactSummary: `target=${target}\nretentionDays=${retentionDays}`,
      riskLevel: 'high',
      run: async () => {
        const res = await adminDbGovernanceService.pruneStorage(target, retentionDays);
        toast.success('Storage Pruned', `Deleted ${res.deletedCount} row(s) from ${target}.`);
        await loadEvolution();
      },
    });
  };

  const handleToggleCron = (jobId: number, currentActive: boolean, scheduleOverride?: string) => {
    guardAdminAction({
      title: scheduleOverride
        ? `Update Cron #${jobId} Schedule`
        : `${currentActive ? 'Pause' : 'Activate'} Cron Job #${jobId}`,
      description: 'pg_cron জবের স্ট্যাটাস বা শিডিউল আপডেট হবে।',
      impactSummary: `jobId=${jobId}\nactive=${scheduleOverride ? currentActive : !currentActive}${scheduleOverride ? `\nschedule=${scheduleOverride}` : ''}`,
      riskLevel: 'medium',
      run: async () => {
        await adminDbGovernanceService.updateCronJob(jobId, {
          active: scheduleOverride ? undefined : !currentActive,
          schedule: scheduleOverride,
        });
        toast.success('pg_cron Updated', `Cron job #${jobId} updated.`);
        await loadEvolution();
      },
    });
  };

  if (mode === 'decisions') {
    return (
      <div data-testid="ai-decisions-governance-panel" className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(['pending_verification', 'approved', 'promoted', 'rejected', 'all'] as const).map(
              (st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer ${
                    statusFilter === st
                      ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 border-transparent'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {st}
                </button>
              )
            )}
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
              source: {storage}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadDecisions()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Candidate Review Queue */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
          <div className="px-4 py-3 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              AI Decision Candidates ({candidates.length})
            </h3>
            <span className="text-[11px] text-slate-500">Rule 13 &amp; 14 Review Gate</span>
          </div>
          {candidates.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No decision candidates match filter &ldquo;{statusFilter}&rdquo;.
            </div>
          ) : (
            candidates.map((cand) => (
              <div
                key={cand.id}
                data-testid={`decision-candidate-${cand.id}`}
                className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">
                      #{cand.id}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                      {cand.task_type}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono text-[10px]">
                      {cand.status}
                    </span>
                    <span className="text-[11px] text-slate-500 font-mono">
                      {cand.agent} · {cand.repo}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {cand.decision}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                    {cand.reason}
                  </p>
                </div>

                {cand.status !== 'promoted' && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid={`promote-candidate-${cand.id}`}
                      onClick={() => handlePromote(cand)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Promote</span>
                    </button>
                    {cand.status !== 'rejected' && (
                      <button
                        type="button"
                        data-testid={`reject-candidate-${cand.id}`}
                        onClick={() => handleReject(cand)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Promoted Verified Memories */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
          <div className="px-4 py-3 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Promoted Verified Memories ({verifiedMemories.length})
            </h3>
            <span className="text-[11px] text-slate-500">public.ai_verified_memories</span>
          </div>
          {verifiedMemories.slice(0, 25).map((mem) => (
            <div
              key={mem.id}
              className="p-3.5 flex items-center justify-between gap-3 text-xs"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                    #{mem.id}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                    {mem.task_family}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    by {mem.promoted_by || 'validator'}
                  </span>
                </div>
                <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                  {mem.decision}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleRevokeVerified(mem)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-medium shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Revoke</span>
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div data-testid="evolution-storage-governance-panel" className="space-y-5">
      {/* Storage & Retention KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-cyan-500" />
            <span>Total Database Size</span>
          </div>
          <div className="text-xl font-bold mt-1 text-slate-900 dark:text-white">
            {overview?.total_db_pretty || '—'}
          </div>
          <div className="text-[11px] text-slate-400 font-mono mt-0.5">source: {storage}</div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">evolution_logs Rows</div>
          <div className="text-xl font-bold mt-1 text-amber-600 dark:text-amber-400">
            {(overview?.evolution_logs_count ?? 0).toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {overview?.tables?.find((t) => t.table_name === 'evolution_logs')?.pretty_size || '7d retention'}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-[11px] text-slate-500">Pending Proposals</div>
          <div className="text-xl font-bold mt-1 text-slate-900 dark:text-white">
            {overview?.pending_proposals_count ?? proposals.length}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">public.improvement_proposals</div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>Retention Prune RPC</span>
            <input
              type="number"
              min={1}
              max={365}
              value={retentionDays}
              onChange={(e) => setRetentionDays(Math.max(1, Number(e.target.value) || 7))}
              aria-label="Retention days"
              className="w-14 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-right font-mono text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              data-testid="prune-evolution-logs-btn"
              onClick={() => handlePruneStorage('evolution_logs')}
              className="px-2 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold cursor-pointer"
            >
              Prune Logs
            </button>
            <button
              type="button"
              onClick={() => handlePruneStorage('learning_data')}
              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium cursor-pointer"
            >
              Prune Learning
            </button>
          </div>
        </div>
      </div>

      {/* pg_cron Jobs Control */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
        <div className="px-4 py-3 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-cyan-500" />
            <span>Live pg_cron Retention Jobs ({overview?.cron_jobs?.length ?? 0})</span>
          </h3>
        </div>
        {(overview?.cron_jobs || []).map((job) => (
          <div
            key={job.jobid}
            className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
          >
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                  {job.jobname}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                    job.active
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                  }`}
                >
                  {job.active ? 'ACTIVE' : 'PAUSED'}
                </span>
              </div>
              <p className="font-mono text-[11px] text-slate-500 truncate">{job.command}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                type="text"
                value={editingCronSchedule[job.jobid] ?? job.schedule}
                onChange={(e) =>
                  setEditingCronSchedule((prev) => ({ ...prev, [job.jobid]: e.target.value }))
                }
                aria-label={`Schedule for ${job.jobname}`}
                className="w-28 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
              />
              {editingCronSchedule[job.jobid] &&
                editingCronSchedule[job.jobid] !== job.schedule && (
                  <button
                    type="button"
                    onClick={() =>
                      handleToggleCron(job.jobid, job.active, editingCronSchedule[job.jobid])
                    }
                    className="px-2.5 py-1 rounded bg-cyan-600 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    Save Cron
                  </button>
                )}
              <button
                type="button"
                onClick={() => handleToggleCron(job.jobid, job.active)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium cursor-pointer"
              >
                <Play className="w-3 h-3" />
                <span>{job.active ? 'Pause' : 'Enable'}</span>
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Self-Evolution Proposals Queue */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 text-purple-500" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Self-Evolution Proposals ({proposals.length})
            </h3>
            {(['PROPOSED', 'APPROVED', 'REJECTED', 'ARCHIVED', 'ALL'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setProposalFilter(st)}
                className={`px-2 py-0.5 rounded text-[10px] font-mono cursor-pointer ${
                  proposalFilter === st
                    ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
          <button
            type="button"
            data-testid="bulk-archive-proposals-btn"
            onClick={handleBulkArchiveProposals}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-xs font-semibold cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Bulk Archive Pending</span>
          </button>
        </div>
        {proposals.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No proposals in status &ldquo;{proposalFilter}&rdquo;.
          </div>
        ) : (
          proposals.slice(0, 40).map((prop) => (
            <div
              key={prop.id}
              className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-bold">#{prop.id}</span>
                  <span className="px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-700 dark:text-purple-300 font-mono text-[10px]">
                    {prop.proposal_type}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">{prop.target}</span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                    {prop.status}
                  </span>
                </div>
                <p className="text-slate-800 dark:text-slate-200">{prop.reason}</p>
                {prop.expected_benefit && (
                  <p className="text-[11px] text-slate-500">Benefit: {prop.expected_benefit}</p>
                )}
              </div>
              {prop.status === 'PROPOSED' && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleProposalAction(prop, 'APPROVED')}
                    className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => handleProposalAction(prop, 'REJECTED')}
                    className="px-2.5 py-1 rounded border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-[11px] font-semibold cursor-pointer"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => handleProposalAction(prop, 'ARCHIVED')}
                    className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] cursor-pointer"
                  >
                    Archive
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
