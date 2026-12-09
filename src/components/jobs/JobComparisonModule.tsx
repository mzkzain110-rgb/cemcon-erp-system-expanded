import React, { useState, useEffect, useMemo } from 'react';
import {
  GitCompareArrows,
  Search,
  RefreshCw,
  Briefcase,
  Calculator,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  Plus,
  Edit3,
  Printer,
  ArrowRight,
  Layers,
  Users,
  Wrench,
  DollarSign,
  BookOpen,
  X,
} from 'lucide-react';
import { CemconCompanyInfo } from '../hr/HRPrintableForms';
import { NewJobEstimationModal } from './NewJobEstimationModal';

interface JobComparisonModuleProps {
  activeCompany: CemconCompanyInfo;
  tenantName: string;
  onOpenJobs?: () => void;
  onOpenJobCosting?: () => void;
  onEditJob?: (job: any) => void;
}

interface ComparisonRow {
  job: any;
  jobNumber: string;
  clientName: string;
  location: string;
  description: string;
  jobStatus: string;
  priority: string;
  // Planned (Job Order)
  plannedMaterials: number;
  plannedLabour: number;
  plannedEquipment: number;
  plannedOverheads: number;
  plannedTotal: number;
  // Actual (Job Costing)
  costings: any[];
  actualMaterials: number;
  actualLabour: number;
  actualSubcontract: number;
  actualMisc: number;
  actualTotal: number;
  actualSellingOrContract: number;
  // GL Journals
  glJournals: any[];
  glJournalDebitTotal: number;
  // Variance
  variance: number; // plannedTotal - actualTotal (+ = Under Budget / Savings, - = Over Budget)
  variancePct: number;
  utilizationPct: number;
  budgetStatus: 'PENDING_ACTUALS' | 'WITHIN_BUDGET' | 'NEAR_LIMIT' | 'OVER_BUDGET' | 'UNBUDGETED_ACTUAL';
}

const safeParseArray = (val: any): any[] => {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

const formatAED = (amount: number): string =>
  `AED ${Number(amount || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const JobComparisonModule: React.FC<JobComparisonModuleProps> = ({
  activeCompany,
  tenantName,
  onOpenJobs,
  onOpenJobCosting,
  onEditJob,
}) => {
  const [jobs, setJobs] = useState<any[]>([]);
  const [costings, setCostings] = useState<any[]>([]);
  const [journals, setJournals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'WITHIN_BUDGET' | 'OVER_BUDGET' | 'PENDING_ACTUALS' | 'UNBUDGETED_ACTUAL'>('ALL');

  // Drilldown & Quick Record Actual Cost modal
  const [selectedRow, setSelectedRow] = useState<ComparisonRow | null>(null);
  const [costingModalJobNum, setCostingModalJobNum] = useState<string | null>(null);
  const [editingCostingItem, setEditingCostingItem] = useState<any | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  };

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    Promise.all([
      fetch('/api/jobs').then((r) => r.json()).catch(() => ({ data: [] })),
      fetch('/api/estimations').then((r) => r.json()).catch(() => ({ data: [] })),
      fetch('/api/accounting/journals').then((r) => r.json()).catch(() => ({ data: [] })),
    ])
      .then(([jobsRes, costingsRes, journalsRes]) => {
        if (!mounted) return;
        const jList = Array.isArray(jobsRes) ? jobsRes : jobsRes?.data || [];
        const cList = Array.isArray(costingsRes) ? costingsRes : costingsRes?.data || [];
        const jrList = Array.isArray(journalsRes) ? journalsRes : journalsRes?.data || [];
        setJobs(jList);
        setCostings(cList);
        setJournals(jrList);
        setLoading(false);
      })
      .catch((err) => {
        if (!mounted) return;
        console.error('Failed to load job comparison data:', err);
        setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [refreshTrigger, activeCompany?.code, activeCompany?.name]);

  const comparisonRows: ComparisonRow[] = useMemo(() => {
    return jobs.map((job) => {
      const jobNumber = String(job.job_number || '').trim();
      const materials = safeParseArray(job.materials_json);
      const manpower = safeParseArray(job.manpower_json);
      const equipment = safeParseArray(job.equipment_json);

      const plannedMaterials = materials.reduce(
        (sum, m) => sum + (Number(m.totalCost) || Number(m.qty || 0) * Number(m.rate || 0)),
        0
      );
      const plannedLabour = manpower.reduce(
        (sum, p) =>
          sum +
          (Number(p.totalCost) ||
            (Number(p.totalDays) || Number(p.nos || 0) * Number(p.noOfDays || 0)) * Number(p.ratePerDay || 0)),
        0
      );
      const plannedEquipment = equipment.reduce(
        (sum, e) =>
          sum + (Number(e.totalCost) || Number(e.quantity || 0) * Number(e.days || 0) * Number(e.ratePerDay || 0)),
        0
      );
      const plannedOverheads = Number(job.overheads_estimate || 0);
      const computedPlannedSum = plannedMaterials + plannedLabour + plannedEquipment + plannedOverheads;
      const plannedTotal = Number(job.total_estimated_cost || 0) > 0 ? Number(job.total_estimated_cost) : computedPlannedSum;

      // Match actual job costing entries for this job number
      const matchedCostings = costings.filter(
        (c) => String(c.job_number || '').trim().toLowerCase() === jobNumber.toLowerCase()
      );
      const actualMaterials = matchedCostings.reduce((sum, c) => sum + Number(c.total_material_cost || 0), 0);
      const actualLabour = matchedCostings.reduce((sum, c) => sum + Number(c.total_labour_cost || 0), 0);
      const actualSubcontract = matchedCostings.reduce((sum, c) => sum + Number(c.total_subcontract_cost || 0), 0);
      const actualMisc = matchedCostings.reduce((sum, c) => sum + Number(c.total_misc_cost || 0), 0);
      const actualTotal = matchedCostings.reduce((sum, c) => sum + Number(c.total_job_cost || 0), 0);
      const actualSellingOrContract = matchedCostings.reduce(
        (sum, c) => sum + Number(c.selling_price || c.contract_target_price || 0),
        0
      );

      // Match Jobwise GL Journals
      const matchedJournals = journals.filter(
        (jr) =>
          (jobNumber && String(jr.job_number || '').trim().toLowerCase() === jobNumber.toLowerCase()) ||
          (job.job_id && jr.job_id === job.job_id)
      );
      const glJournalDebitTotal = matchedJournals.reduce((sum, jr) => sum + Number(jr.total_debit || 0), 0);

      const variance = plannedTotal - actualTotal;
      const variancePct = plannedTotal > 0 ? (variance / plannedTotal) * 100 : 0;
      const utilizationPct = plannedTotal > 0 ? (actualTotal / plannedTotal) * 100 : 0;

      let budgetStatus: ComparisonRow['budgetStatus'] = 'PENDING_ACTUALS';
      if (matchedCostings.length === 0 && actualTotal === 0) {
        budgetStatus = 'PENDING_ACTUALS';
      } else if (plannedTotal <= 0 && actualTotal > 0) {
        budgetStatus = 'UNBUDGETED_ACTUAL';
      } else if (actualTotal > plannedTotal) {
        budgetStatus = 'OVER_BUDGET';
      } else if (utilizationPct >= 85) {
        budgetStatus = 'NEAR_LIMIT';
      } else {
        budgetStatus = 'WITHIN_BUDGET';
      }

      return {
        job,
        jobNumber,
        clientName: job.client_name || 'Client Not Specified',
        location: job.location || 'Site Not Specified',
        description: job.scope_description || job.title || 'Job Order',
        jobStatus: job.status || 'OPEN',
        priority: job.priority || 'Normal',
        plannedMaterials,
        plannedLabour,
        plannedEquipment,
        plannedOverheads,
        plannedTotal,
        costings: matchedCostings,
        actualMaterials,
        actualLabour,
        actualSubcontract,
        actualMisc,
        actualTotal,
        actualSellingOrContract,
        glJournals: matchedJournals,
        glJournalDebitTotal,
        variance,
        variancePct,
        utilizationPct,
        budgetStatus,
      };
    });
  }, [jobs, costings, journals]);

  // Keep selected drilldown in sync when data refreshes
  const activeSelectedRow = useMemo(() => {
    if (!selectedRow) return null;
    return comparisonRows.find((r) => r.job.job_id === selectedRow.job.job_id) || selectedRow;
  }, [comparisonRows, selectedRow]);

  const filteredRows = useMemo(() => {
    return comparisonRows.filter((r) => {
      const matchesStatus =
        statusFilter === 'ALL' ||
        (statusFilter === 'WITHIN_BUDGET' && (r.budgetStatus === 'WITHIN_BUDGET' || r.budgetStatus === 'NEAR_LIMIT')) ||
        r.budgetStatus === statusFilter;

      const q = searchQuery.trim().toLowerCase();
      const matchesQuery =
        !q ||
        r.jobNumber.toLowerCase().includes(q) ||
        r.clientName.toLowerCase().includes(q) ||
        r.location.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q);

      return matchesStatus && matchesQuery;
    });
  }, [comparisonRows, statusFilter, searchQuery]);

  // Summary KPIs
  const summary = useMemo(() => {
    const totalOrderBudget = comparisonRows.reduce((s, r) => s + r.plannedTotal, 0);
    const totalActualCost = comparisonRows.reduce((s, r) => s + r.actualTotal, 0);
    const totalGlPosted = comparisonRows.reduce((s, r) => s + r.glJournalDebitTotal, 0);
    const netVariance = totalOrderBudget - totalActualCost;
    const netVariancePct = totalOrderBudget > 0 ? (netVariance / totalOrderBudget) * 100 : 0;
    const overBudgetCount = comparisonRows.filter((r) => r.budgetStatus === 'OVER_BUDGET').length;
    const withinBudgetCount = comparisonRows.filter(
      (r) => r.budgetStatus === 'WITHIN_BUDGET' || r.budgetStatus === 'NEAR_LIMIT'
    ).length;
    const pendingActualsCount = comparisonRows.filter((r) => r.budgetStatus === 'PENDING_ACTUALS').length;

    return {
      totalJobs: comparisonRows.length,
      totalOrderBudget,
      totalActualCost,
      totalGlPosted,
      netVariance,
      netVariancePct,
      overBudgetCount,
      withinBudgetCount,
      pendingActualsCount,
    };
  }, [comparisonRows]);

  const handlePrintComparison = () => {
    window.print();
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">
            <GitCompareArrows className="h-5 w-5 text-cyan-400" />
            <span>Job Comparison — Job Order vs Actual Job Cost</span>
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Side-by-side comparison of Controlled Job Order estimates against actual incurred Job Costing sheets & posted Jobwise GL Journals for{' '}
            <strong className="text-slate-200">{activeCompany?.name || tenantName}</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setRefreshTrigger((prev) => prev + 1)}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          {onOpenJobs && (
            <button
              onClick={onOpenJobs}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-blue-300 border border-slate-700 text-xs font-medium transition"
            >
              <Briefcase className="h-3.5 w-3.5" />
              <span>Job Orders</span>
            </button>
          )}

          {onOpenJobCosting && (
            <button
              onClick={onOpenJobCosting}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 text-xs font-medium transition"
            >
              <Calculator className="h-3.5 w-3.5" />
              <span>Job Costing</span>
            </button>
          )}

          <button
            onClick={handlePrintComparison}
            className="no-print flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold shadow-sm transition"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print Report</span>
          </button>
        </div>
      </div>

      {toastMsg && (
        <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 flex-shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
          <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>Total Job Order Budget</span>
            <Briefcase className="h-4 w-4 text-blue-400" />
          </div>
          <div className="text-xl font-bold font-mono text-white mt-1.5">{formatAED(summary.totalOrderBudget)}</div>
          <div className="text-[11px] text-slate-400 mt-1">
            Across <span className="text-slate-200 font-semibold">{summary.totalJobs}</span> controlled job orders
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
          <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>Total Actual Job Cost</span>
            <Calculator className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="text-xl font-bold font-mono text-emerald-400 mt-1.5">{formatAED(summary.totalActualCost)}</div>
          <div className="text-[11px] text-slate-400 mt-1">
            GL Journals Posted: <span className="text-slate-200 font-mono">{formatAED(summary.totalGlPosted)}</span>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
          <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>Overall Order vs Cost Variance</span>
            {summary.netVariance >= 0 ? (
              <TrendingUp className="h-4 w-4 text-emerald-400" />
            ) : (
              <TrendingDown className="h-4 w-4 text-rose-400" />
            )}
          </div>
          <div
            className={`text-xl font-bold font-mono mt-1.5 ${
              summary.netVariance >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {summary.netVariance >= 0 ? '+' : ''}
            {formatAED(summary.netVariance)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {summary.netVariance >= 0 ? 'Under Budget' : 'Over Budget'} ({summary.netVariancePct.toFixed(1)}%)
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
          <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>Job Budget Health</span>
            <AlertTriangle className="h-4 w-4 text-amber-400" />
          </div>
          <div className="flex items-baseline gap-3 mt-1.5">
            <span className="text-xl font-bold font-mono text-emerald-400">{summary.withinBudgetCount}</span>
            <span className="text-[11px] text-slate-400">Within</span>
            <span className="text-xl font-bold font-mono text-rose-400">{summary.overBudgetCount}</span>
            <span className="text-[11px] text-slate-400">Over</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {summary.pendingActualsCount} job{summary.pendingActualsCount === 1 ? '' : 's'} awaiting actual costing
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by Job #, Client Name, Location, or Description..."
            className="w-full pl-9 pr-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'ALL', label: `All (${comparisonRows.length})` },
              { id: 'WITHIN_BUDGET', label: `Within Budget (${summary.withinBudgetCount})` },
              { id: 'OVER_BUDGET', label: `Over Budget (${summary.overBudgetCount})` },
              { id: 'PENDING_ACTUALS', label: `Pending Actuals (${summary.pendingActualsCount})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              onClick={() => setStatusFilter(f.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition border ${
                statusFilter === f.id
                  ? 'bg-cyan-600 text-white border-cyan-500'
                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Comparison Register Table */}
      <div className="rounded-xl border border-slate-800 bg-slate-900 overflow-hidden shadow-xl">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <div className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-cyan-400" />
            <span>Controlled Job Order vs Actual Job Costing Register</span>
          </div>
          <span className="text-[11px] font-mono text-slate-400">Showing {filteredRows.length} Jobs</span>
        </div>

        {loading ? (
          <div className="p-12 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
            <RefreshCw className="h-6 w-6 animate-spin text-cyan-400" />
            <span>Loading Job Orders, Actual Job Costing & GL Journals...</span>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-400 space-y-2">
            <Briefcase className="h-7 w-7 text-slate-600 mx-auto" />
            <div className="font-semibold text-slate-300">No matching jobs found</div>
            <p className="text-slate-500">Create a Job Order or adjust your search filter to compare job order budgets with actual costs.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/80 text-slate-400 uppercase text-[10px] tracking-wider border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4 font-semibold">Job Order #</th>
                  <th className="py-3 px-4 font-semibold">Client / Location</th>
                  <th className="py-3 px-4 font-semibold text-right">Job Order Budget</th>
                  <th className="py-3 px-4 font-semibold text-right">Actual Job Cost</th>
                  <th className="py-3 px-4 font-semibold text-right">GL Journals Posted</th>
                  <th className="py-3 px-4 font-semibold text-right">Variance (AED / %)</th>
                  <th className="py-3 px-4 font-semibold text-center">Comparison Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filteredRows.map((row) => {
                  const isSelected = activeSelectedRow?.job.job_id === row.job.job_id;
                  const statusBadge =
                    row.budgetStatus === 'OVER_BUDGET'
                      ? { label: 'Over Budget', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' }
                      : row.budgetStatus === 'NEAR_LIMIT'
                      ? { label: 'Near Budget Limit', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' }
                      : row.budgetStatus === 'WITHIN_BUDGET'
                      ? { label: 'Within Budget', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' }
                      : row.budgetStatus === 'UNBUDGETED_ACTUAL'
                      ? { label: 'Actuals Only (No Budget)', cls: 'bg-purple-500/15 text-purple-300 border-purple-500/30' }
                      : { label: 'Awaiting Actuals', cls: 'bg-slate-800 text-slate-400 border-slate-700' };

                  return (
                    <tr
                      key={row.job.job_id || row.jobNumber}
                      onClick={() => setSelectedRow(row)}
                      className={`cursor-pointer transition ${
                        isSelected ? 'bg-cyan-950/30' : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-mono font-bold text-blue-400 text-sm">{row.jobNumber}</div>
                        <div className="text-[10px] font-mono text-slate-500">{row.jobStatus}</div>
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        <div className="font-semibold text-white truncate">{row.clientName}</div>
                        <div className="text-[11px] text-slate-400 truncate">{row.location}</div>
                        <div className="text-[10px] text-slate-500 truncate mt-0.5">{row.description}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-slate-200">
                        {row.plannedTotal > 0 ? (
                          formatAED(row.plannedTotal)
                        ) : (
                          <span className="text-slate-500 italic text-[11px]">Not estimated yet</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-emerald-400">
                        {row.costings.length > 0 ? (
                          <div>
                            <div>{formatAED(row.actualTotal)}</div>
                            <div className="text-[10px] text-slate-400 font-normal">
                              {row.costings.length} costing sheet{row.costings.length > 1 ? 's' : ''}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-500 font-normal">AED 0.00</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-300">
                        {row.glJournals.length > 0 ? (
                          <div>
                            <div>{formatAED(row.glJournalDebitTotal)}</div>
                            <div className="text-[10px] text-slate-500">{row.glJournals.length} entries</div>
                          </div>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold">
                        {row.plannedTotal === 0 && row.actualTotal === 0 ? (
                          <span className="text-slate-500">—</span>
                        ) : (
                          <div className={row.variance >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            <div>
                              {row.variance >= 0 ? '+' : ''}
                              {formatAED(row.variance)}
                            </div>
                            {row.plannedTotal > 0 && (
                              <div className="text-[10px] font-normal text-slate-400">
                                {row.utilizationPct.toFixed(1)}% utilized
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className={`inline-block text-[10px] px-2 py-0.5 rounded font-mono border ${statusBadge.cls}`}>
                          {statusBadge.label}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setSelectedRow(row)}
                            className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300 text-[11px] font-medium transition"
                            title="Inspect Side-by-Side Comparison"
                          >
                            <Eye className="h-3 w-3" />
                            <span>Compare</span>
                          </button>
                          <button
                            onClick={() => {
                              setEditingCostingItem(null);
                              setCostingModalJobNum(row.jobNumber);
                            }}
                            className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[11px] font-medium transition"
                            title="Record Actual Job Cost for this Job"
                          >
                            <Plus className="h-3 w-3" />
                            <span>Add Cost</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Side-by-Side Comparison Drilldown Panel */}
      {activeSelectedRow && (
        <div className="rounded-2xl border border-cyan-500/30 bg-slate-900 shadow-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800 bg-slate-950/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-bold text-blue-400">{activeSelectedRow.jobNumber}</span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
                <span className="text-sm font-bold text-white">{activeSelectedRow.clientName}</span>
                <span className="text-[11px] text-slate-400">({activeSelectedRow.location})</span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">{activeSelectedRow.description}</p>
            </div>

            <div className="no-print flex items-center gap-2">
              {onEditJob && (
                <button
                  onClick={() => onEditJob(activeSelectedRow.job)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-blue-300 border border-slate-700 text-xs font-semibold transition"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>Edit Job Order</span>
                </button>
              )}
              <button
                onClick={() => {
                  setEditingCostingItem(null);
                  setCostingModalJobNum(activeSelectedRow.jobNumber);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Record Actual Cost</span>
              </button>
              <button
                onClick={() => setSelectedRow(null)}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition"
                title="Close Comparison Panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="p-5 space-y-5">
            {/* Category-by-Category Comparison Table */}
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/80 text-slate-400 uppercase text-[10px] tracking-wider border-b border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Cost Category</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Job Order Budget (Planned)</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Actual Job Cost (Incurred)</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Variance (Order - Actual)</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Budget Used</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {[
                    {
                      label: 'Materials & Consumables',
                      icon: Layers,
                      color: 'text-blue-400',
                      planned: activeSelectedRow.plannedMaterials,
                      actual: activeSelectedRow.actualMaterials,
                    },
                    {
                      label: 'Manpower & Labour Hours',
                      icon: Users,
                      color: 'text-indigo-400',
                      planned: activeSelectedRow.plannedLabour,
                      actual: activeSelectedRow.actualLabour,
                    },
                    {
                      label: 'Equipment & Subcontracting',
                      icon: Wrench,
                      color: 'text-amber-400',
                      planned: activeSelectedRow.plannedEquipment,
                      actual: activeSelectedRow.actualSubcontract,
                    },
                    {
                      label: 'Overheads & Miscellaneous',
                      icon: DollarSign,
                      color: 'text-purple-400',
                      planned: activeSelectedRow.plannedOverheads,
                      actual: activeSelectedRow.actualMisc,
                    },
                  ].map((cat) => {
                    const Icon = cat.icon;
                    const diff = cat.planned - cat.actual;
                    const pct = cat.planned > 0 ? (cat.actual / cat.planned) * 100 : 0;
                    return (
                      <tr key={cat.label} className="hover:bg-slate-800/30">
                        <td className="py-2.5 px-4 font-medium text-slate-200 flex items-center gap-2">
                          <Icon className={`h-3.5 w-3.5 ${cat.color}`} />
                          <span>{cat.label}</span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-300">{formatAED(cat.planned)}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-emerald-400">
                          {formatAED(cat.actual)}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono font-semibold ${
                            diff >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {diff >= 0 ? '+' : ''}
                          {formatAED(diff)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-400">
                          {cat.planned > 0 ? `${pct.toFixed(1)}%` : cat.actual > 0 ? 'Unbudgeted' : '—'}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="bg-slate-950/70 font-bold border-t border-slate-700">
                    <td className="py-3 px-4 text-white">TOTAL JOB ORDER vs ACTUAL COST</td>
                    <td className="py-3 px-4 text-right font-mono text-white">
                      {formatAED(activeSelectedRow.plannedTotal)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-emerald-400">
                      {formatAED(activeSelectedRow.actualTotal)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono ${
                        activeSelectedRow.variance >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {activeSelectedRow.variance >= 0 ? '+' : ''}
                      {formatAED(activeSelectedRow.variance)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-200">
                      {activeSelectedRow.plannedTotal > 0 ? `${activeSelectedRow.utilizationPct.toFixed(1)}%` : '—'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Bottom Two Columns: Linked Actual Costing Sheets & Posted GL Journals */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Linked Actual Costing Sheets */}
              <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Calculator className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Actual Job Costing Sheets ({activeSelectedRow.costings.length})</span>
                  </h4>
                  <button
                    onClick={() => {
                      setEditingCostingItem(null);
                      setCostingModalJobNum(activeSelectedRow.jobNumber);
                    }}
                    className="text-[11px] text-emerald-400 hover:text-emerald-300 font-semibold flex items-center gap-1"
                  >
                    <Plus className="h-3 w-3" /> Add Sheet
                  </button>
                </div>

                {activeSelectedRow.costings.length === 0 ? (
                  <p className="text-xs text-slate-500 italic py-2">
                    No actual job costing entries recorded yet for Job {activeSelectedRow.jobNumber}.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {activeSelectedRow.costings.map((c) => (
                      <div
                        key={c.estimation_id}
                        className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="font-mono font-bold text-emerald-300">
                            {c.estimation_number} <span className="text-slate-500 font-normal">({c.estimation_date || 'N/A'})</span>
                          </div>
                          <div className="text-[11px] text-slate-400 truncate max-w-xs">{c.project_name}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-white">{formatAED(Number(c.total_job_cost || 0))}</span>
                          <button
                            onClick={() => {
                              setEditingCostingItem(c);
                              setCostingModalJobNum(activeSelectedRow.jobNumber);
                            }}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-blue-300 text-[10px] font-semibold"
                          >
                            Edit
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Linked Jobwise GL Journals */}
              <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5 text-blue-400" />
                    <span>Posted Jobwise GL Journals ({activeSelectedRow.glJournals.length})</span>
                  </h4>
                  <span className="font-mono text-xs font-bold text-blue-300">
                    {formatAED(activeSelectedRow.glJournalDebitTotal)}
                  </span>
                </div>

                {activeSelectedRow.glJournals.length === 0 ? (
                  <p className="text-xs text-slate-500 italic py-2">
                    No jobwise journal entries posted to General Ledger for Job {activeSelectedRow.jobNumber} yet.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {activeSelectedRow.glJournals.map((jr) => (
                      <div
                        key={jr.journal_id}
                        className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="font-mono font-bold text-blue-300">
                            {jr.journal_number} <span className="text-slate-500 font-normal">({jr.entry_date})</span>
                          </div>
                          <div className="text-[11px] text-slate-400 truncate max-w-xs">{jr.memo || 'GL Journal Entry'}</div>
                        </div>
                        <div className="font-mono font-bold text-slate-200">{formatAED(Number(jr.total_debit || 0))}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Record or Edit Actual Job Cost directly from Comparison */}
      {(costingModalJobNum !== null || editingCostingItem !== null) && (
        <NewJobEstimationModal
          isOpen={true}
          onClose={() => {
            setCostingModalJobNum(null);
            setEditingCostingItem(null);
          }}
          onSaved={(savedItem) => {
            if (savedItem?.estimation_id) {
              setCostings((prev) => [savedItem, ...prev.filter((c) => c.estimation_id !== savedItem.estimation_id)]);
            }
            setCostingModalJobNum(null);
            setEditingCostingItem(null);
            setRefreshTrigger((prev) => prev + 1);
            showToast(`Actual Job Cost saved for Job ${savedItem?.job_number || costingModalJobNum || ''}.`);
          }}
          activeCompany={activeCompany}
          existingJobs={jobs}
          editEstimation={editingCostingItem}
          defaultJobNumber={costingModalJobNum || ''}
        />
      )}
    </div>
  );
};
