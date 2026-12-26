import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FileText,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../../utils/i18n';
import { adminWriteErrorMessage } from '../../utils/adminWriteError';
import { guardAdminAction } from '../../utils/adminGuard';
import { DataSourceBadge } from '../common/DataSourceBadge';
import {
  adminAgentRulesService,
  type AgentRulesSummary,
  type RuleProposal,
  type RuleProposalStatus,
} from '../../services/adminAgentRulesService';

/**
 * Admin → Security & Governance → Agent Rules (OA-002)
 *
 * rules.yml / AGENTS.md আপডেট-প্রস্তাব queue-র মালিকানা UI। প্রস্তাব যায়
 * Supabase `agent_rule_updates`-এ (status=proposed); রাতের
 * `apply-agent-rule-proposals` জব rules.yml-এ render করে auto-PR খোলে;
 * এখান থেকে অ্যাডমিন applied (auto-PR নম্বরসহ) বা rejected চিহ্নিত করেন।
 * সব কল admin-authenticated `/api/admin/agent-rules/*` রাউটে — UI সরাসরি
 * Supabase বা core-এ যায় না।
 */

const INPUT_CLASS =
  'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-400';

const STATUS_STYLE: Record<RuleProposalStatus, string> = {
  proposed: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20',
  applied: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
  rejected: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20',
};

type StatusFilter = 'all' | RuleProposalStatus;

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

/**
 * ফর্মের label + control এক সাথে — `htmlFor` সরাসরি input/textarea-র `id`-এ
 * যুক্ত (implicit label-wrap নয়, তাই accessible name অটো মেলে)।
 */
function FormRow({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1">
      <label htmlFor={htmlFor} className="text-xs font-medium text-slate-500 dark:text-slate-400">
        {label}
      </label>
      {children}
    </div>
  );
}

export const AdminAgentRulesView: React.FC = () => {
  useI18n();
  const [summary, setSummary] = useState<AgentRulesSummary | null>(null);
  const [proposals, setProposals] = useState<RuleProposal[]>([]);
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // create form
  const [ruleKey, setRuleKey] = useState('');
  const [title, setTitle] = useState('');
  const [ruleText, setRuleText] = useState('');
  const [saving, setSaving] = useState(false);
  const [formMsg, setFormMsg] = useState<string | null>(null);
  const [listMsg, setListMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextSummary, nextProposals] = await Promise.all([
        adminAgentRulesService.getSummary(),
        adminAgentRulesService.listProposals(filter === 'all' ? undefined : filter),
      ]);
      setSummary(nextSummary);
      setProposals(nextProposals);
    } catch (err) {
      setError(adminWriteErrorMessage(err, 'Failed to load agent-rule proposals'));
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const createProposal = useCallback(async () => {
    setFormMsg(null);
    const nextRuleKey = ruleKey.trim();
    const nextTitle = title.trim();
    const nextRuleText = ruleText.trim();
    if (!/^[a-z0-9_]{3,60}$/.test(nextRuleKey)) {
      setFormMsg('rule_key: 3–60 chars — শুধু a-z, 0-9 ও underscore (snake_case)।');
      return;
    }
    if (nextTitle.length < 3 || nextTitle.length > 200) {
      setFormMsg('title: 3–200 characters প্রয়োজন।');
      return;
    }
    if (nextRuleText.length < 10 || nextRuleText.length > 4000) {
      setFormMsg('rule_text: 10–4000 characters প্রয়োজন।');
      return;
    }
    setSaving(true);
    try {
      const created = await adminAgentRulesService.createProposal({
        rule_key: nextRuleKey,
        title: nextTitle,
        rule_text: nextRuleText,
      });
      setRuleKey('');
      setTitle('');
      setRuleText('');
      await load();
      setFormMsg(`Queued: ${created.proposal_id} (sha ${created.content_sha256}…)`);
    } catch (err) {
      setFormMsg(adminWriteErrorMessage(err, 'Failed to queue proposal'));
    } finally {
      setSaving(false);
    }
  }, [ruleKey, title, ruleText, load]);

  const flipStatus = useCallback(
    (proposal: RuleProposal, next: 'applied' | 'rejected') => {
      setListMsg(null);
      let appliedPr: number | undefined;
      if (next === 'applied') {
        const raw = window.prompt('Auto-PR number (ঐচ্ছিক — blank রাখুন):', '');
        if (raw === null) return;
        const trimmed = raw.trim();
        if (trimmed) {
          const pr = Number(trimmed);
          if (!Number.isInteger(pr) || pr < 1) {
            setListMsg('PR number 1+ integer হতে হবে।');
            return;
          }
          appliedPr = pr;
        }
      }
      guardAdminAction({
        title: next === 'applied' ? 'Proposal applied করুন' : 'Proposal rejected করুন',
        description:
          next === 'applied'
            ? `"${proposal.title}" applied হিসেবে চিহ্নিত হবে।`
            : `"${proposal.title}" rejected হবে — rules.yml-এ কিছু যাবে না।`,
        impactSummary: `proposal=${proposal.proposal_id} status=${next}`,
        riskLevel: 'high',
        run: async () => {
          try {
            await adminAgentRulesService.setProposalStatus(proposal.proposal_id, {
              status: next,
              applied_pr: appliedPr,
            });
            await load();
            setListMsg(`${proposal.title} → ${next}`);
          } catch (err) {
            setListMsg(adminWriteErrorMessage(err, 'Failed to update proposal status'));
          }
        },
      });
    },
    [load]
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-slate-500 dark:text-slate-400">
        <RefreshCw className="mr-2 h-5 w-5 animate-spin" /> Loading agent-rule proposals…
      </div>
    );
  }

  const counts = summary?.proposals ?? { proposed: 0, applied: 0, rejected: 0 };
  const filters: StatusFilter[] = ['all', 'proposed', 'applied', 'rejected'];

  return (
    <div className="flex-1 overflow-y-auto w-full space-y-6">
      <div className="flex items-center justify-between">
        <DataSourceBadge
          source={error ? 'degraded' : 'live'}
          reason={error || 'core /admin-api/agent-rules (Supabase agent_rule_updates)'}
        />
      </div>
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-600 dark:text-rose-400">
          <AlertTriangle className="h-4 w-4 shrink-0" /> {error}
        </div>
      )}

      <p className="rounded-lg border border-amber-500/30 p-3 text-sm text-amber-700 dark:text-amber-300">
        প্রস্তাব queue-তে যায় → রাতের <code>apply-agent-rule-proposals</code> জব rules.yml-এ render
        করে auto-PR খোলে → মার্জ হলে এখানে applied চিহ্নিত করুন। SSOT পরিবর্তন সবসময় constitution
        rules.yml — হাতে সরাসরি নয়।
      </p>

      {/* Counts */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[
          {
            key: 'proposed',
            icon: <FileText className="h-5 w-5" />,
            label: 'Proposed',
            value: counts.proposed,
            accent: 'text-amber-600 bg-amber-500/10 dark:text-amber-400',
          },
          {
            key: 'applied',
            icon: <CheckCircle2 className="h-5 w-5" />,
            label: 'Applied',
            value: counts.applied,
            accent: 'text-emerald-600 bg-emerald-500/10 dark:text-emerald-400',
          },
          {
            key: 'rejected',
            icon: <XCircle className="h-5 w-5" />,
            label: 'Rejected',
            value: counts.rejected,
            accent: 'text-rose-600 bg-rose-500/10 dark:text-rose-400',
          },
        ].map((tile) => (
          <div
            key={tile.key}
            className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <span
              className={`mb-2 inline-flex h-9 w-9 items-center justify-center rounded-lg ${tile.accent}`}
            >
              {tile.icon}
            </span>
            <p className="text-2xl font-bold text-slate-800 dark:text-slate-100">{tile.value}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{tile.label}</p>
          </div>
        ))}
      </div>

      {/* SSOT state */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3 dark:border-slate-800">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
            <BookOpen className="h-4 w-4" /> Constitution SSOT
          </h3>
          <button
            onClick={() => void load()}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className="h-3 w-3" /> Refresh
          </button>
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 px-5 py-4 text-sm sm:grid-cols-2">
          <div className="flex gap-2">
            <dt className="text-slate-500 dark:text-slate-400">SSOT:</dt>
            <dd className="font-mono text-xs text-slate-700 dark:text-slate-200">
              {summary?.ssot ?? '—'}
            </dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-slate-500 dark:text-slate-400">rules_version:</dt>
            <dd className="text-slate-700 dark:text-slate-200">{summary?.rules_version ?? '—'}</dd>
          </div>
          <div className="flex gap-2 sm:col-span-2">
            <dt className="shrink-0 text-slate-500 dark:text-slate-400">Generated:</dt>
            <dd className="text-xs text-slate-600 dark:text-slate-300">
              {summary?.generated ?? '—'}
            </dd>
          </div>
          <div className="flex gap-2 sm:col-span-2">
            <dt className="shrink-0 text-slate-500 dark:text-slate-400">Public sync:</dt>
            <dd className="text-xs text-slate-600 dark:text-slate-300">
              {summary?.public_sync ?? '—'}
            </dd>
          </div>
          <div className="flex gap-2 sm:col-span-2">
            <dt className="shrink-0 text-slate-500 dark:text-slate-400">Owner Action Queue:</dt>
            <dd className="text-xs text-slate-600 dark:text-slate-300">
              issue #{summary?.owner_action_queue_issue ?? '—'}
            </dd>
          </div>
        </dl>
      </section>

      {/* Create proposal */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-3 dark:border-slate-800">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
            <Plus className="h-4 w-4" /> Queue a rule update
          </h3>
        </div>
        <div className="border-b border-slate-200 p-4 dark:border-slate-800">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormRow label="Rule key (snake_case)" htmlFor="agent-rule-key">
              <input
                id="agent-rule-key"
                className={INPUT_CLASS}
                value={ruleKey}
                onChange={(e) => setRuleKey(e.target.value)}
                placeholder="memory_retention_days"
              />
            </FormRow>
            <FormRow label="Title" htmlFor="agent-rule-title">
              <input
                id="agent-rule-title"
                className={INPUT_CLASS}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Raise memory retention to 30 days"
              />
            </FormRow>
          </div>
          <div className="mt-3">
            <FormRow label="Rule text (rules.yml entry body)" htmlFor="agent-rule-text">
              <textarea
                id="agent-rule-text"
                className={`${INPUT_CLASS} min-h-28`}
                value={ruleText}
                onChange={(e) => setRuleText(e.target.value)}
                placeholder="Retention: …"
              />
            </FormRow>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <button
              disabled={saving || !!error}
              onClick={() => void createProposal()}
              className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50"
            >
              <Plus className="mr-1 inline h-4 w-4" /> Queue Proposal
            </button>
            {formMsg && <p className="text-xs text-slate-500 dark:text-slate-400">{formMsg}</p>}
          </div>
        </div>
      </section>

      {/* Proposal queue */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3 dark:border-slate-800">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
            <ShieldCheck className="h-4 w-4" /> Proposal queue
          </h3>
          <div className="flex items-center gap-1">
            {filters.map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`rounded-md px-2 py-1 text-xs capitalize ${
                  filter === f
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
        {listMsg && (
          <p className="border-b border-slate-100 px-5 py-2 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            {listMsg}
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2 font-medium">Proposal</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Created</th>
                <th className="px-4 py-2 font-medium">Auto-PR</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {proposals.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                    No proposals{filter === 'all' ? '' : ` (${filter})`} yet.
                  </td>
                </tr>
              )}
              {proposals.map((p) => (
                <tr key={p.proposal_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2">
                    <div className="font-medium text-slate-800 dark:text-slate-100">{p.title}</div>
                    <div className="font-mono text-xs text-slate-500">{p.rule_key}</div>
                  </td>
                  <td className="px-4 py-2">
                    <span
                      className={`inline-flex rounded border px-1.5 py-0.5 text-xs ${STATUS_STYLE[p.status]}`}
                    >
                      {p.status}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-xs text-slate-500">
                    <div>{formatDateTime(p.created_at)}</div>
                    <div className="truncate" title={p.created_by ?? ''}>
                      {p.created_by ?? '—'}
                    </div>
                  </td>
                  <td className="px-4 py-2 text-xs text-slate-500">
                    {p.applied_pr ? `#${p.applied_pr}` : '—'}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {p.status === 'proposed' && (
                      <div className="flex justify-end gap-2">
                        <button
                          aria-label={`Apply ${p.title}`}
                          onClick={() => void flipStatus(p, 'applied')}
                          className="rounded-md border border-emerald-500/30 px-2 py-1 text-xs text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400"
                        >
                          Apply
                        </button>
                        <button
                          aria-label={`Reject ${p.title}`}
                          onClick={() => void flipStatus(p, 'rejected')}
                          className="rounded-md border border-rose-500/30 px-2 py-1 text-xs text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="flex items-center gap-1.5 text-xs text-slate-400">
        <Lock className="h-3 w-3" /> All changes are admin-authenticated; every proposal is recorded
        in Supabase with creator and timestamps.
      </p>
    </div>
  );
};
