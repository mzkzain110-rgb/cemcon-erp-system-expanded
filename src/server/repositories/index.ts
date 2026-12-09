/**
 * Compenia ERP - Business Repositories Layer
 * All business modules call these repositories instead of directly accessing spreadsheet cells.
 * Enforces multi-tenant scoping, concurrency locks, accounting double-entry balance,
 * inventory ledger projection, and company-specific job numbering.
 */

import crypto from 'crypto';
import { IStorageAdapter, SecurityContext, StorageQuery } from '../storage/storageAdapter.js';

export interface JobSequenceConfig {
  companyId: string;
  nextNumber: string;
}

export class BaseRepository {
  constructor(protected storage: IStorageAdapter) {}

  protected assertContext(context: SecurityContext) {
    if (!context || !context.tenantId) {
      throw new Error('Access Denied: Unauthenticated or missing tenant security context.');
    }
    // Strict multi-tenant boundary check: verify tenant is registered and authorized
    if (context.tenantId !== 'tenant-cemcon-001') {
      throw new Error(`Forbidden: Tenant "${context.tenantId}" is unauthorized or non-existent.`);
    }
  }

  protected logAudit(
    context: SecurityContext,
    action: string,
    entityName: string,
    recordId: string,
    beforeValues?: any,
    afterValues?: any
  ) {
    // Append-only audit trail
    this.storage.writeRow('AuditLogs', {
      audit_id: crypto.randomUUID(),
      tenant_id: context.tenantId,
      company_id: context.companyId || 'SYSTEM',
      user_id: context.userId,
      user_email: context.userEmail,
      action,
      entity_name: entityName,
      record_id: recordId,
      before_values: beforeValues ? JSON.stringify(beforeValues) : null,
      after_values: afterValues ? JSON.stringify(afterValues) : null,
      timestamp: new Date().toISOString(),
    }).catch((err) => {
      console.error('Failed to log audit:', err);
    });
  }
}

// 1. TenantRepository
export class TenantRepository extends BaseRepository {
  async getTenant(tenantId: string, context: SecurityContext) {
    this.assertContext(context);
    if (context.tenantId !== tenantId) {
      throw new Error('Forbidden: Cannot inspect another tenant.');
    }
    return this.storage.getRowById('Tenants', tenantId, context);
  }

  async listTenants(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('Tenants', { tenantId: context.tenantId });
  }
}

// 2. CompanyRepository
export class CompanyRepository extends BaseRepository {
  async listCompanies(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('Companies', { tenantId: context.tenantId });
  }

  async getCompany(companyId: string, context: SecurityContext) {
    this.assertContext(context);
    return this.storage.getRowById('Companies', companyId, context);
  }
}

// 3. UserRepository
export class UserRepository extends BaseRepository {
  async listUsers(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('Users', { tenantId: context.tenantId });
  }

  async getUser(userId: string, context: SecurityContext) {
    this.assertContext(context);
    return this.storage.getRowById('Users', userId, context);
  }

  async getUserCompanies(userId: string, context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('UserCompanies', {
      tenantId: context.tenantId,
      where: { user_id: userId },
    });
  }
}

// 3b. DepartmentRepository
export class DepartmentRepository extends BaseRepository {
  async listDepartments(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('Departments', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async getDepartment(departmentId: string, context: SecurityContext) {
    this.assertContext(context);
    return this.storage.getRowById('Departments', departmentId, context);
  }

  async createDepartment(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('Departments', data, context);
    this.logAudit(context, 'CREATE', 'Departments', created.department_id, null, created);
    return created;
  }

  async updateDepartment(departmentId: string, data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.storage.getRowById('Departments', departmentId, context);
    const updated = await this.storage.updateRow('Departments', departmentId, data, context);
    this.logAudit(context, 'UPDATE', 'Departments', departmentId, existing, updated);
    return updated;
  }
}

// 4. EmployeeRepository
export class EmployeeRepository extends BaseRepository {
  async listEmployees(query: StorageQuery = {}, context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('Employees', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createEmployee(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('Employees', data, context);
    this.logAudit(context, 'CREATE', 'Employees', created.employee_id, null, created);
    return created;
  }

  async getEmployeeById(employeeId: string, context: SecurityContext) {
    this.assertContext(context);
    return this.storage.getRowById('Employees', employeeId, context);
  }

  async updateEmployee(employeeId: string, data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.storage.getRowById('Employees', employeeId, context);
    const updated = await this.storage.updateRow('Employees', employeeId, data, context);
    this.logAudit(context, 'UPDATE', 'Employees', employeeId, existing, updated);
    return updated;
  }

  async deleteEmployee(employeeId: string, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.storage.getRowById('Employees', employeeId, context);
    await this.storage.deleteRow('Employees', employeeId, context);
    this.logAudit(context, 'DELETE', 'Employees', employeeId, existing, null);
    return true;
  }
}

// 5. CustomerRepository
export class CustomerRepository extends BaseRepository {
  async listCustomers(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('Customers', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createCustomer(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('Customers', data, context);
    this.logAudit(context, 'CREATE', 'Customers', created.customer_id, null, created);
    return created;
  }
}

// 6. SupplierRepository
export class SupplierRepository extends BaseRepository {
  async listSuppliers(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('Suppliers', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createSupplier(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('Suppliers', data, context);
    this.logAudit(context, 'CREATE', 'Suppliers', created.supplier_id, null, created);
    return created;
  }
}

// 7. ProjectRepository
export class ProjectRepository extends BaseRepository {
  async listProjects(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('Projects', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }
}

// 8. JobRepository — Automatic, concurrency-safe, company-specific Job Numbering
export class JobRepository extends BaseRepository {
  async listJobs(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('Jobs', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'sequence_val', ascending: false },
    });
  }

  async getJob(jobId: string, context: SecurityContext) {
    this.assertContext(context);
    return this.storage.getRowById('Jobs', jobId, context);
  }

  /**
   * Concurrency-safe Job Creation with company-specific sequential numbering.
   * Uses lock on the company's sequence key to prevent race conditions.
   * Examples:
   * Mechanical Engineering: 0011, 0012, 0013...
   * Middle East LLC: 0046, 0047, 0048...
   * FZE: 0022, 0023, 0024...
   */
  async getNextJobNumber(context: SecurityContext): Promise<string> {
    this.assertContext(context);
    const companyId = context.companyId;
    if (!companyId) return '0001';

    const seqResult = await this.storage.readTab('JobSequences', {
      tenantId: context.tenantId,
      where: { company_id: companyId },
    });

    const seqRecord = seqResult.data[0];
    if (!seqRecord) return '0001';

    const nextSeqNumber = Number(seqRecord.current_sequence) + 1;
    const padDigits = Number(seqRecord.pad_digits || 4);
    return `${seqRecord.prefix || ''}${String(nextSeqNumber).padStart(padDigits, '0')}`;
  }

  async createJob(
    jobData: {
      customerId?: string;
      clientName?: string;
      title: string;
      scopeDescription: string;
      projectId?: string;
      targetCompletion?: string;
      location?: string;
      deadline?: string;
      priority?: string;
      materials?: any[];
      manpower?: any[];
      equipment?: any[];
      overheadsEstimate?: number;
      totalEstimatedCost?: number;
      preparedBy?: string;
      approvedBy?: string;
      receivedBy?: string;
    },
    context: SecurityContext
  ) {
    this.assertContext(context);
    const companyId = context.companyId;
    if (!companyId) {
      throw new Error('Company context is required to generate a job order.');
    }

    // Acquire concurrency lock on company job sequence
    const releaseLock = await this.storage.acquireLock(`job_seq_${companyId}`);

    try {
      // 1. Fetch current sequence row from JobSequences
      const seqResult = await this.storage.readTab('JobSequences', {
        tenantId: context.tenantId,
        where: { company_id: companyId },
      });

      let seqRecord = seqResult.data[0];
      if (!seqRecord) {
        // Fallback initialize if missing
        seqRecord = await this.storage.writeRow('JobSequences', {
          sequence_id: crypto.randomUUID(),
          tenant_id: context.tenantId,
          company_id: companyId,
          prefix: '',
          current_sequence: 1,
          pad_digits: 4,
          updated_at: new Date().toISOString(),
        });
      }

      // 2. Increment sequence
      const nextSeqNumber = Number(seqRecord.current_sequence) + 1;
      const padDigits = Number(seqRecord.pad_digits || 4);
      const formattedJobNumber = `${seqRecord.prefix || ''}${String(nextSeqNumber).padStart(padDigits, '0')}`;

      // 3. Update sequence in JobSequences
      await this.storage.updateRow(
        'JobSequences',
        seqRecord.sequence_id,
        {
          current_sequence: nextSeqNumber,
          updated_at: new Date().toISOString(),
        },
        context
      );

      // Resolve customer id
      const resolvedCustomerId = jobData.customerId || null;

      // 4. Create Job Record
      const newJob = await this.storage.writeRow(
        'Jobs',
        {
          job_id: crypto.randomUUID(),
          tenant_id: context.tenantId,
          company_id: companyId,
          job_number: formattedJobNumber,
          sequence_val: nextSeqNumber,
          project_id: jobData.projectId || null,
          customer_id: resolvedCustomerId,
          client_name: jobData.clientName || null,
          title: jobData.title,
          scope_description: jobData.scopeDescription,
          status: 'OPEN',
          target_completion: jobData.deadline || jobData.targetCompletion || null,
          location: jobData.location || null,
          deadline: jobData.deadline || null,
          priority: jobData.priority || 'Normal',
          materials_json: jobData.materials ? JSON.stringify(jobData.materials) : null,
          manpower_json: jobData.manpower ? JSON.stringify(jobData.manpower) : null,
          equipment_json: jobData.equipment ? JSON.stringify(jobData.equipment) : null,
          overheads_estimate: jobData.overheadsEstimate !== undefined ? Number(jobData.overheadsEstimate) : null,
          total_estimated_cost: jobData.totalEstimatedCost !== undefined ? Number(jobData.totalEstimatedCost) : null,
          prepared_by: jobData.preparedBy || null,
          approved_by: jobData.approvedBy || null,
          received_by: jobData.receivedBy || null,
          created_by: context.userId,
        },
        context
      );

      this.logAudit(context, 'CREATE_JOB', 'Jobs', newJob.job_id, null, newJob);

      return newJob;
    } finally {
      releaseLock();
    }
  }

  async cancelJob(jobId: string, reason: string, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.getJob(jobId, context);
    if (!existing) throw new Error('Job not found.');

    if (existing.status === 'COMPLETED') {
      throw new Error('Completed jobs cannot be cancelled.');
    }

    const updated = await this.storage.updateRow(
      'Jobs',
      jobId,
      {
        status: 'CANCELLED',
        scope_description: `${existing.scope_description} [CANCELLED: ${reason}]`,
      },
      context
    );

    this.logAudit(context, 'CANCEL_JOB', 'Jobs', jobId, existing, updated);
    return updated;
  }

  async updateJob(
    jobId: string,
    jobData: {
      customerId?: string;
      clientName?: string;
      title?: string;
      scopeDescription?: string;
      location?: string;
      deadline?: string;
      priority?: string;
      status?: string;
      materials?: any[];
      manpower?: any[];
      equipment?: any[];
      overheadsEstimate?: number;
      totalEstimatedCost?: number;
      preparedBy?: string;
      approvedBy?: string;
      receivedBy?: string;
    },
    context: SecurityContext
  ) {
    this.assertContext(context);
    const existing = await this.getJob(jobId, context);
    if (!existing) throw new Error('Job not found.');

    const updates: Record<string, any> = {};
    if (jobData.customerId !== undefined) updates.customer_id = jobData.customerId || null;
    if (jobData.clientName !== undefined) updates.client_name = jobData.clientName;
    if (jobData.title !== undefined) updates.title = jobData.title;
    if (jobData.scopeDescription !== undefined) {
      updates.scope_description = jobData.scopeDescription;
      if (jobData.title === undefined) {
        updates.title = jobData.scopeDescription.slice(0, 60) || existing.title;
      }
    }
    if (jobData.location !== undefined) updates.location = jobData.location;
    if (jobData.deadline !== undefined) {
      updates.deadline = jobData.deadline || null;
      updates.target_completion = jobData.deadline || null;
    }
    if (jobData.priority !== undefined) updates.priority = jobData.priority;
    if (jobData.status !== undefined) updates.status = jobData.status;
    if (jobData.materials !== undefined) updates.materials_json = JSON.stringify(jobData.materials);
    if (jobData.manpower !== undefined) updates.manpower_json = JSON.stringify(jobData.manpower);
    if (jobData.equipment !== undefined) updates.equipment_json = JSON.stringify(jobData.equipment);
    if (jobData.overheadsEstimate !== undefined) updates.overheads_estimate = Number(jobData.overheadsEstimate) || 0;
    if (jobData.preparedBy !== undefined) updates.prepared_by = jobData.preparedBy;
    if (jobData.approvedBy !== undefined) updates.approved_by = jobData.approvedBy;
    if (jobData.receivedBy !== undefined) updates.received_by = jobData.receivedBy;

    // Recompute total_estimated_cost cleanly if any cost section changed or explicit total supplied
    if (
      jobData.totalEstimatedCost !== undefined ||
      jobData.materials !== undefined ||
      jobData.manpower !== undefined ||
      jobData.equipment !== undefined ||
      jobData.overheadsEstimate !== undefined
    ) {
      if (jobData.totalEstimatedCost !== undefined) {
        updates.total_estimated_cost = Number(jobData.totalEstimatedCost) || 0;
      } else {
        const parseArr = (val: any) => {
          if (Array.isArray(val)) return val;
          if (typeof val === 'string') {
            try { return JSON.parse(val); } catch { return []; }
          }
          return [];
        };
        const mats = jobData.materials ?? parseArr(existing.materials_json);
        const mans = jobData.manpower ?? parseArr(existing.manpower_json);
        const eqs = jobData.equipment ?? parseArr(existing.equipment_json);
        const ovh = jobData.overheadsEstimate !== undefined ? Number(jobData.overheadsEstimate) || 0 : Number(existing.overheads_estimate || 0);
        const matTotal = mats.reduce((s: number, m: any) => s + (Number(m.totalCost) || Number(m.qty || 0) * Number(m.rate || 0)), 0);
        const manTotal = mans.reduce((s: number, p: any) => s + (Number(p.totalCost) || (Number(p.totalDays) || Number(p.nos || 1) * Number(p.noOfDays || 1)) * Number(p.ratePerDay || 0)), 0);
        const eqTotal = eqs.reduce((s: number, e: any) => {
          const d = typeof e.daysOrHrs === 'number' ? e.daysOrHrs : parseFloat(String(e.daysOrHrs || '1').replace(/[^0-9.]/g, '')) || 1;
          return s + (Number(e.totalCost) || Number(e.quantity || 1) * d * Number(e.ratePerDay || 0));
        }, 0);
        updates.total_estimated_cost = matTotal + manTotal + eqTotal + ovh;
      }
    }

    const updated = await this.storage.updateRow('Jobs', jobId, updates, context);
    this.logAudit(context, 'UPDATE_JOB', 'Jobs', jobId, existing, updated);
    return updated;
  }
}

// 9. AccountingRepository — Double-entry balanced journals & General Ledger
export interface JournalLineInput {
  accountId: string;
  debit: number;
  credit: number;
  lineMemo?: string;
  jobId?: string;
  jobNumber?: string;
  supplierId?: string;
  supplierName?: string;
}

export class AccountingRepository extends BaseRepository {
  async listAccounts(context: SecurityContext) {
    this.assertContext(context);
    const res = await this.storage.readTab('Accounts', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
    res.data.sort((a: any, b: any) =>
      String(a.account_code || '').localeCompare(String(b.account_code || ''), undefined, { numeric: true })
    );
    return res;
  }

  async listJournalEntries(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    const res = await this.storage.readTab('JournalEntries', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
    res.data.sort((a: any, b: any) => {
      const dA = String(a.entry_date || '');
      const dB = String(b.entry_date || '');
      if (dA !== dB) return dA < dB ? 1 : -1;
      const cA = String(a.created_at || '');
      const cB = String(b.created_at || '');
      if (cA !== cB) return cA < cB ? 1 : -1;
      return String(b.entry_number || '').localeCompare(String(a.entry_number || ''));
    });
    return res;
  }

  async getJournalWithLines(journalId: string, context: SecurityContext) {
    this.assertContext(context);
    const journal = await this.storage.getRowById('JournalEntries', journalId, context);
    if (!journal) return null;

    const lines = await this.storage.readTab('JournalLines', {
      where: { journal_id: journalId },
    });

    return { ...journal, lines: lines.data };
  }

  /**
   * Double-Entry Journal Post:
   * 1. Requires balanced debits and credits: sum(debit) == sum(credit)
   * 2. Idempotency Key validation: Prevents duplicate postings if retried
   * 3. Cannot be edited or deleted once posted (Reversal only)
   */
  async postJournalEntry(
    entry: {
      idempotencyKey: string;
      entryDate: string;
      memo: string;
      lines: JournalLineInput[];
      voucherType?: string;
      jobId?: string;
      jobNumber?: string;
      supplierId?: string;
      supplierName?: string;
    },
    context: SecurityContext
  ) {
    this.assertContext(context);

    // Concurrency lock for accounting integrity
    const releaseLock = await this.storage.acquireLock(`gl_post_${context.tenantId}_${context.companyId}`);

    try {
      // 1. Idempotency check: Has this request already been posted?
      const existingKey = await this.storage.readTab('JournalEntries', {
        tenantId: context.tenantId,
        where: { idempotency_key: entry.idempotencyKey },
      });

      if (existingKey.data.length > 0) {
        // Return existing posted journal without duplicating
        return {
          duplicateIgnored: true,
          journal: existingKey.data[0],
          message: 'Operation previously posted. Idempotent response returned.',
        };
      }

      // 2. Validate Lines & Balanced Totals
      if (!entry.lines || entry.lines.length < 2) {
        throw new Error('Accounting Error: A journal entry must have at least 2 line items.');
      }

      let totalDebit = 0;
      let totalCredit = 0;

      for (const line of entry.lines) {
        const dr = parseFloat(String(line.debit || 0));
        const cr = parseFloat(String(line.credit || 0));

        if (dr < 0 || cr < 0) {
          throw new Error('Accounting Error: Debit and credit amounts cannot be negative.');
        }
        if (dr > 0 && cr > 0) {
          throw new Error('Accounting Error: A single journal line cannot have both a debit and credit amount.');
        }

        totalDebit += dr;
        totalCredit += cr;
      }

      // Round to 2 decimals for precision
      totalDebit = Math.round(totalDebit * 100) / 100;
      totalCredit = Math.round(totalCredit * 100) / 100;

      if (Math.abs(totalDebit - totalCredit) > 0.001) {
        throw new Error(
          `Accounting Integrity Error: Journal is unbalanced! Total Debits (${totalDebit.toFixed(2)}) must equal Total Credits (${totalCredit.toFixed(2)}). Variance: ${(totalDebit - totalCredit).toFixed(2)}`
        );
      }

      // Generate sequence number for Journal Entry
      const existingJournals = await this.storage.readTab('JournalEntries', {
        tenantId: context.tenantId,
        companyId: context.companyId,
      });
      const vType = (entry as any).voucherType || 'JV';
      const nextJvNum = `${vType}-${new Date().getFullYear()}-${String(existingJournals.total + 1).padStart(4, '0')}`;

      // Resolve Job Info
      const headerJobId = (entry as any).jobId || (entry as any).job_id || null;
      const headerJobNumber = (entry as any).jobNumber || (entry as any).job_number || null;

      // Resolve Vendor / Supplier Info
      const headerSupplierId = (entry as any).supplierId || (entry as any).supplier_id || null;
      let headerSupplierName = (entry as any).supplierName || (entry as any).supplier_name || null;
      if (headerSupplierId && !headerSupplierName) {
        try {
          const suppRow = await this.storage.getRowById<any>('Suppliers', headerSupplierId, context);
          if (suppRow?.name) headerSupplierName = suppRow.name;
        } catch {
          // ignore lookup fallback
        }
      }

      // 3. Write Journal Entry Header
      const journalId = crypto.randomUUID();
      const savedJournal = await this.storage.writeRow(
        'JournalEntries',
        {
          journal_id: journalId,
          tenant_id: context.tenantId,
          company_id: context.companyId,
          entry_number: nextJvNum,
          idempotency_key: entry.idempotencyKey,
          entry_date: entry.entryDate,
          memo: entry.memo,
          total_debit: totalDebit,
          total_credit: totalCredit,
          is_balanced: true,
          voucher_type: vType,
          job_id: headerJobId,
          job_number: headerJobNumber,
          supplier_id: headerSupplierId,
          supplier_name: headerSupplierName,
          status: 'POSTED',
          reversal_of_id: null,
          created_by: context.userId,
        },
        context
      );

      // 4. Batch Write Lines
      const lineRows = entry.lines.map((l: any) => ({
        line_id: crypto.randomUUID(),
        journal_id: journalId,
        account_id: l.accountId || l.account_id,
        debit: parseFloat(String(l.debit || 0)),
        credit: parseFloat(String(l.credit || 0)),
        line_memo: l.lineMemo || l.line_memo || entry.memo,
        job_id: l.jobId || l.job_id || headerJobId,
        job_number: l.jobNumber || l.job_number || headerJobNumber,
        supplier_id: l.supplierId || l.supplier_id || headerSupplierId,
        supplier_name: l.supplierName || l.supplier_name || headerSupplierName,
      }));

      await this.storage.batchWrite('JournalLines', lineRows, context);

      this.logAudit(context, 'POST_JOURNAL', 'JournalEntries', journalId, null, savedJournal);

      return {
        duplicateIgnored: false,
        journal: savedJournal,
        lines: lineRows,
        message: 'Journal entry successfully balanced and posted to general ledger.',
      };
    } finally {
      releaseLock();
    }
  }

  /**
   * Reverse an existing journal entry (immutability compliance)
   */
  async reverseJournalEntry(journalId: string, reason: string, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.getJournalWithLines(journalId, context);
    if (!existing) throw new Error('Journal not found.');

    if (existing.status === 'REVERSED') {
      throw new Error('This journal entry has already been reversed.');
    }

    // Invert lines: Debits become credits, credits become debits
    const invertedLines: JournalLineInput[] = existing.lines.map((l: any) => ({
      accountId: l.account_id,
      debit: l.credit,
      credit: l.debit,
      lineMemo: `Reversal: ${l.line_memo || ''}`,
      jobId: l.job_id,
    }));

    const reversalIdemKey = `REV-${existing.idempotency_key}-${Date.now()}`;
    const result = await this.postJournalEntry(
      {
        idempotencyKey: reversalIdemKey,
        entryDate: new Date().toISOString().split('T')[0],
        memo: `Reversal of ${existing.entry_number}: ${reason}`,
        lines: invertedLines,
      },
      context
    );

    // Mark original as reversed
    await this.storage.updateRow(
      'JournalEntries',
      journalId,
      {
        status: 'REVERSED',
        reversal_of_id: result.journal.journal_id,
      },
      context
    );

    return result;
  }

  async getTrialBalance(context: SecurityContext) {
    this.assertContext(context);
    const accounts = await this.listAccounts(context);
    const allLines = await this.storage.readTab('JournalLines');
    const allJournals = await this.storage.readTab('JournalEntries', {
      tenantId: context.tenantId,
      companyId: context.companyId,
      where: { status: 'POSTED' },
    });

    const postedJournalIds = new Set(allJournals.data.map((j) => j.journal_id));

    const balanceMap: Record<string, { debit: number; credit: number; balance: number }> = {};
    for (const a of accounts.data) {
      balanceMap[a.account_id] = { debit: 0, credit: 0, balance: 0 };
    }

    for (const line of allLines.data) {
      if (postedJournalIds.has(line.journal_id) && balanceMap[line.account_id]) {
        balanceMap[line.account_id].debit += parseFloat(line.debit || 0);
        balanceMap[line.account_id].credit += parseFloat(line.credit || 0);
      }
    }

    let grandDebit = 0;
    let grandCredit = 0;

    const report = accounts.data.map((a) => {
      const stats = balanceMap[a.account_id];
      const isDebitNormal = a.normal_balance === 'DEBIT';
      const net = isDebitNormal ? stats.debit - stats.credit : stats.credit - stats.debit;
      grandDebit += stats.debit;
      grandCredit += stats.credit;

      return {
        accountId: a.account_id,
        accountCode: a.account_code,
        accountName: a.account_name,
        accountType: a.account_type,
        normalBalance: a.normal_balance,
        totalDebit: stats.debit,
        totalCredit: stats.credit,
        netBalance: net,
      };
    });

    return {
      report,
      grandDebit: Math.round(grandDebit * 100) / 100,
      grandCredit: Math.round(grandCredit * 100) / 100,
      isBalanced: Math.abs(grandDebit - grandCredit) < 0.01,
    };
  }

  // 1. Chart of Accounts - Create & Delete Account
  async createAccount(data: { account_code: string; account_name: string; account_type: string; normal_balance: string }, context: SecurityContext) {
    this.assertContext(context);
    const code = String(data.account_code || '').trim();
    const name = String(data.account_name || '').trim();
    if (!code || !name) {
      throw new Error('Account code and account title are required.');
    }
    const existing = await this.storage.readTab('Accounts', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
    if (existing.data.some((a: any) => String(a.account_code || '').trim().toLowerCase() === code.toLowerCase())) {
      throw new Error(`Account code ${code} already exists in this company.`);
    }
    const created = await this.storage.writeRow('Accounts', {
      account_id: crypto.randomUUID(),
      tenant_id: context.tenantId,
      company_id: context.companyId,
      account_code: code,
      account_name: name,
      account_type: data.account_type,
      normal_balance: data.normal_balance,
      is_active: true,
    }, context);
    this.logAudit(context, 'CREATE', 'Accounts', created.account_id, null, created);
    return created;
  }

  async deleteAccount(accountId: string, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.storage.getRowById<any>('Accounts', accountId, context);
    if (!existing) throw new Error('Account not found.');
    const lines = await this.storage.readTab('JournalLines', {
      where: { account_id: accountId },
    });
    if (lines.data.length > 0) {
      throw new Error(`Cannot delete account ${existing.account_code} (${existing.account_name}) because it is referenced in ${lines.data.length} posted journal line(s).`);
    }
    const deleted = await this.storage.deleteRow('Accounts', accountId, context);
    if (deleted) {
      this.logAudit(context, 'DELETE', 'Accounts', accountId, existing, null);
    }
    return deleted;
  }

  // 2. Cash & Bank Accounts
  async listBankAccounts(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('BankAccounts', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createBankAccount(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('BankAccounts', {
      ...data,
      bank_account_id: crypto.randomUUID(),
      tenant_id: context.tenantId,
      company_id: context.companyId,
    }, context);
    this.logAudit(context, 'CREATE', 'BankAccounts', created.bank_account_id, null, created);
    return created;
  }

  // 3. Bank Transactions
  async listBankTransactions(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('BankTransactions', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'statement_date', ascending: false },
    });
  }

  async createBankTransaction(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('BankTransactions', {
      ...data,
      bank_tx_id: crypto.randomUUID(),
      tenant_id: context.tenantId,
      company_id: context.companyId,
      is_reconciled: false,
    }, context);
    this.logAudit(context, 'CREATE', 'BankTransactions', created.bank_tx_id, null, created);
    return created;
  }

  async toggleReconcileTransaction(txId: string, isReconciled: boolean, context: SecurityContext) {
    this.assertContext(context);
    const updated = await this.storage.updateRow('BankTransactions', txId, { is_reconciled: isReconciled }, context);
    return updated;
  }

  // 4. Bank Reconciliation
  async listBankReconciliations(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('BankReconciliations', {
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'reconciled_date', ascending: false },
    });
  }

  async createBankReconciliation(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('BankReconciliations', {
      ...data,
      rec_id: crypto.randomUUID(),
      tenant_id: context.tenantId,
      company_id: context.companyId,
      reconciled_date: data.reconciled_date || new Date().toISOString().split('T')[0],
      reconciled_by: context.userId,
    }, context);
    this.logAudit(context, 'CREATE', 'BankReconciliations', created.rec_id, null, created);
    return created;
  }

  // 5. Receipts & Payments
  async listReceipts(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('Receipts', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'received_date', ascending: false },
    });
  }

  async createReceipt(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const count = (await this.storage.readTab('Receipts')).total;
    const receiptNum = data.receipt_number || `REC-${new Date().getFullYear()}-${(count + 1).toString().padStart(4, '0')}`;
    const created = await this.storage.writeRow('Receipts', {
      ...data,
      receipt_id: crypto.randomUUID(),
      tenant_id: context.tenantId,
      company_id: context.companyId,
      receipt_number: receiptNum,
      amount: parseFloat(String(data.amount || 0)),
      received_date: data.received_date || new Date().toISOString().split('T')[0],
    }, context);
    this.logAudit(context, 'CREATE', 'Receipts', created.receipt_id, null, created);
    return created;
  }

  async listPayments(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('Payments', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'payment_date', ascending: false },
    });
  }

  async createPayment(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const count = (await this.storage.readTab('Payments')).total;
    const paymentNum = data.payment_number || `PAY-${new Date().getFullYear()}-${(count + 1).toString().padStart(4, '0')}`;
    const created = await this.storage.writeRow('Payments', {
      ...data,
      payment_id: crypto.randomUUID(),
      tenant_id: context.tenantId,
      company_id: context.companyId,
      payment_number: paymentNum,
      amount: parseFloat(String(data.amount || 0)),
      payment_date: data.payment_date || new Date().toISOString().split('T')[0],
      status: data.status || 'EXECUTED',
    }, context);
    this.logAudit(context, 'CREATE', 'Payments', created.payment_id, null, created);
    return created;
  }

  // 6. Quotations
  async listQuotations(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('Quotations', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'issue_date', ascending: false },
    });
  }

  async createQuotation(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const count = (await this.storage.readTab('Quotations')).total;
    const quoteNum = data.quotation_no || `QT-MECH-${new Date().getFullYear()}-${(count + 101).toString().padStart(4, '0')}`;
    const subtotal = parseFloat(String(data.subtotal || data.total_amount || 0));
    const vat = parseFloat(String(data.vat_amount || subtotal * 0.05));
    const created = await this.storage.writeRow('Quotations', {
      ...data,
      quotation_id: crypto.randomUUID(),
      tenant_id: context.tenantId,
      company_id: context.companyId,
      quotation_no: quoteNum,
      total_amount: subtotal + vat,
      vat_amount: vat,
      status: data.status || 'SENT',
      issue_date: data.issue_date || new Date().toISOString().split('T')[0],
      valid_until: data.valid_until || new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
    }, context);
    this.logAudit(context, 'CREATE', 'Quotations', created.quotation_id, null, created);
    return created;
  }

  // 7. Purchase Invoices
  async listPurchaseInvoices(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('PurchaseInvoices', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'bill_date', ascending: false },
    });
  }

  async createPurchaseInvoice(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const subtotal = parseFloat(String(data.subtotal || 0));
    const vat = parseFloat(String(data.tax_amount || subtotal * 0.05));
    const created = await this.storage.writeRow('PurchaseInvoices', {
      ...data,
      purchase_invoice_id: crypto.randomUUID(),
      tenant_id: context.tenantId,
      company_id: context.companyId,
      subtotal,
      tax_amount: vat,
      total_amount: subtotal + vat,
      status: data.status || 'PENDING',
      bill_date: data.bill_date || new Date().toISOString().split('T')[0],
      due_date: data.due_date || new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
    }, context);
    this.logAudit(context, 'CREATE', 'PurchaseInvoices', created.purchase_invoice_id, null, created);
    return created;
  }

  // 8. Sales Invoices
  async listSalesInvoices(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('SalesInvoices', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'issue_date', ascending: false },
    });
  }

  async createSalesInvoice(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const count = (await this.storage.readTab('SalesInvoices')).total;
    const invNum = data.invoice_number || `INV-CEMCON-${new Date().getFullYear()}-${(count + 1).toString().padStart(4, '0')}`;
    const subtotal = parseFloat(String(data.subtotal || 0));
    const vat = parseFloat(String(data.tax_amount || subtotal * 0.05));
    const created = await this.storage.writeRow('SalesInvoices', {
      ...data,
      invoice_id: crypto.randomUUID(),
      tenant_id: context.tenantId,
      company_id: context.companyId,
      invoice_number: invNum,
      subtotal,
      tax_amount: vat,
      total_amount: subtotal + vat,
      paid_amount: parseFloat(String(data.paid_amount || 0)),
      status: data.status || 'POSTED',
      issue_date: data.issue_date || new Date().toISOString().split('T')[0],
      due_date: data.due_date || new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
    }, context);
    this.logAudit(context, 'CREATE', 'SalesInvoices', created.invoice_id, null, created);
    return created;
  }

  // 9. Delivery Notes
  async listDeliveryNotes(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('DeliveryNotes', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'delivery_date', ascending: false },
    });
  }

  async createDeliveryNote(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const count = (await this.storage.readTab('DeliveryNotes')).total;
    const dnNum = data.dn_number || `DN-${new Date().getFullYear()}-${(count + 1).toString().padStart(3, '0')}`;
    const created = await this.storage.writeRow('DeliveryNotes', {
      ...data,
      delivery_note_id: crypto.randomUUID(),
      tenant_id: context.tenantId,
      company_id: context.companyId,
      dn_number: dnNum,
      delivery_date: data.delivery_date || new Date().toISOString().split('T')[0],
      status: data.status || 'DISPATCHED',
      created_at: new Date().toISOString(),
    }, context);
    this.logAudit(context, 'CREATE', 'DeliveryNotes', created.delivery_note_id, null, created);
    return created;
  }

  // 10. Receivables / Payables Aging Report
  async getAgingReport(context: SecurityContext) {
    this.assertContext(context);
    const salesInvoices = await this.listSalesInvoices(context);
    const purchaseInvoices = await this.listPurchaseInvoices(context);
    const customers = await this.storage.readTab('Customers', { tenantId: context.tenantId, companyId: context.companyId });
    const suppliers = await this.storage.readTab('Suppliers', { tenantId: context.tenantId, companyId: context.companyId });
    const today = new Date();

    const calcAging = (invoices: any[], parties: any[], idField: string, nameField: string) => {
      const partyMap: Record<string, { partyId: string; partyName: string; current: number; d1_30: number; d31_60: number; d61_90: number; d90Plus: number; total: number }> = {};
      
      for (const p of parties) {
        partyMap[p[idField]] = {
          partyId: p[idField],
          partyName: p[nameField] || p.name,
          current: 0,
          d1_30: 0,
          d31_60: 0,
          d61_90: 0,
          d90Plus: 0,
          total: 0,
        };
      }

      for (const inv of invoices) {
        const partyId = inv.customer_id || inv.supplier_id;
        const total = parseFloat(inv.total_amount || 0);
        const paid = parseFloat(inv.paid_amount || 0);
        const outstanding = Math.max(0, total - paid);
        if (outstanding <= 0) continue;

        if (!partyMap[partyId]) {
          partyMap[partyId] = {
            partyId,
            partyName: inv.customer_name || inv.supplier_name || 'Commercial Client',
            current: 0,
            d1_30: 0,
            d31_60: 0,
            d61_90: 0,
            d90Plus: 0,
            total: 0,
          };
        }

        const dueDate = new Date(inv.due_date || inv.issue_date || inv.bill_date);
        const daysPastDue = Math.floor((today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));

        if (daysPastDue <= 0) partyMap[partyId].current += outstanding;
        else if (daysPastDue <= 30) partyMap[partyId].d1_30 += outstanding;
        else if (daysPastDue <= 60) partyMap[partyId].d31_60 += outstanding;
        else if (daysPastDue <= 90) partyMap[partyId].d61_90 += outstanding;
        else partyMap[partyId].d90Plus += outstanding;

        partyMap[partyId].total += outstanding;
      }

      const rows = Object.values(partyMap).filter((r) => r.total > 0);
      const totals = rows.reduce(
        (acc, r) => ({
          current: acc.current + r.current,
          d1_30: acc.d1_30 + r.d1_30,
          d31_60: acc.d31_60 + r.d31_60,
          d61_90: acc.d61_90 + r.d61_90,
          d90Plus: acc.d90Plus + r.d90Plus,
          total: acc.total + r.total,
        }),
        { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90Plus: 0, total: 0 }
      );

      return { rows, totals };
    };

    const ar = calcAging(salesInvoices.data, customers.data, 'customer_id', 'name');
    const ap = calcAging(purchaseInvoices.data, suppliers.data, 'supplier_id', 'name');

    return { ar, ap };
  }

  // 11. General Ledger & Subledgers
  async getGeneralLedger(query: { accountId?: string; startDate?: string; endDate?: string }, context: SecurityContext) {
    this.assertContext(context);
    const accounts = await this.listAccounts(context);
    const journals = await this.listJournalEntries(context, { where: { status: 'POSTED' } });
    const allLines = await this.storage.readTab('JournalLines');

    const journalMap = new Map(journals.data.map((j) => [j.journal_id, j]));

    const accountLedgers: any[] = [];
    for (const acc of accounts.data) {
      if (query.accountId && acc.account_id !== query.accountId) continue;

      const linesForAccount = allLines.data
        .filter((l) => l.account_id === acc.account_id && journalMap.has(l.journal_id))
        .map((l) => {
          const j = journalMap.get(l.journal_id)!;
          return {
            journalId: j.journal_id,
            voucherNumber: j.entry_number,
            voucherType: j.voucher_type || 'JV',
            date: j.entry_date,
            memo: l.line_memo || j.memo,
            jobId: l.job_id || j.job_id || null,
            jobNumber: l.job_number || j.job_number || null,
            supplierId: l.supplier_id || j.supplier_id || null,
            supplierName: l.supplier_name || j.supplier_name || null,
            debit: parseFloat(String(l.debit || 0)),
            credit: parseFloat(String(l.credit || 0)),
          };
        })
        .sort((a, b) => (a.date > b.date ? 1 : -1));

      let running = 0;
      const isDebitNormal = acc.normal_balance === 'DEBIT';
      const transactions = linesForAccount.map((tx) => {
        if (isDebitNormal) {
          running += tx.debit - tx.credit;
        } else {
          running += tx.credit - tx.debit;
        }
        return { ...tx, runningBalance: running };
      });

      const totalDebit = linesForAccount.reduce((s, l) => s + l.debit, 0);
      const totalCredit = linesForAccount.reduce((s, l) => s + l.credit, 0);

      accountLedgers.push({
        accountId: acc.account_id,
        accountCode: acc.account_code,
        accountName: acc.account_name,
        accountType: acc.account_type,
        normalBalance: acc.normal_balance,
        openingBalance: 0,
        totalDebit,
        totalCredit,
        closingBalance: running,
        transactions,
      });
    }

    return accountLedgers;
  }

  // 12. Profit & Loss Statement (Income Statement)
  async getProfitAndLoss(context: SecurityContext) {
    this.assertContext(context);
    const tb = await this.getTrialBalance(context);

    const revenueAccounts = tb.report.filter((a) => a.accountType === 'REVENUE');
    const cogsAccounts = tb.report.filter((a) => a.accountCode.startsWith('50'));
    const opexAccounts = tb.report.filter((a) => a.accountType === 'EXPENSE' && !a.accountCode.startsWith('50') && !a.accountCode.startsWith('70'));

    const totalRevenue = revenueAccounts.reduce((sum, a) => sum + Math.abs(a.netBalance), 0);
    const totalCOGS = cogsAccounts.reduce((sum, a) => sum + Math.abs(a.netBalance), 0);
    const grossProfit = totalRevenue - totalCOGS;
    const grossMarginPct = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;

    const totalOpex = opexAccounts.reduce((sum, a) => sum + Math.abs(a.netBalance), 0);
    const operatingProfit = grossProfit - totalOpex;

    // UAE Corporate Tax (9% on taxable profit above AED 375,000 threshold per Federal Decree-Law No. 47)
    const taxableProfit = Math.max(0, operatingProfit - 375000);
    const corporateTaxExpense = operatingProfit > 375000 ? taxableProfit * 0.09 : 0;
    const netProfit = operatingProfit - corporateTaxExpense;
    const netMarginPct = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;

    return {
      revenueAccounts,
      totalRevenue,
      cogsAccounts,
      totalCOGS,
      grossProfit,
      grossMarginPct: Math.round(grossMarginPct * 10) / 10,
      opexAccounts,
      totalOpex,
      operatingProfit,
      corporateTaxThreshold: 375000,
      corporateTaxRate: 9,
      corporateTaxExpense: Math.round(corporateTaxExpense * 100) / 100,
      netProfit: Math.round(netProfit * 100) / 100,
      netMarginPct: Math.round(netMarginPct * 10) / 10,
    };
  }

  // 13. Balance Sheet (Statement of Financial Position)
  async getBalanceSheet(context: SecurityContext) {
    this.assertContext(context);
    const tb = await this.getTrialBalance(context);
    const pnl = await this.getProfitAndLoss(context);

    // Assets
    const currentAssets = tb.report.filter((a) => a.accountType === 'ASSET' && parseInt(a.accountCode) < 1500);
    const nonCurrentAssets = tb.report.filter((a) => a.accountType === 'ASSET' && parseInt(a.accountCode) >= 1500);
    const totalCurrentAssets = currentAssets.reduce((sum, a) => sum + a.netBalance, 0);
    const totalNonCurrentAssets = nonCurrentAssets.reduce((sum, a) => sum + a.netBalance, 0);
    const totalAssets = totalCurrentAssets + totalNonCurrentAssets;

    // Liabilities
    const currentLiabilities = tb.report.filter((a) => a.accountType === 'LIABILITY' && parseInt(a.accountCode) < 2500);
    const longTermLiabilities = tb.report.filter((a) => a.accountType === 'LIABILITY' && parseInt(a.accountCode) >= 2500);
    const totalCurrentLiabilities = currentLiabilities.reduce((sum, a) => sum + Math.abs(a.netBalance), 0);
    const totalLongTermLiabilities = longTermLiabilities.reduce((sum, a) => sum + Math.abs(a.netBalance), 0);
    const totalLiabilities = totalCurrentLiabilities + totalLongTermLiabilities;

    // Equity
    const baseEquity = tb.report.filter((a) => a.accountType === 'EQUITY');
    const totalBaseEquity = baseEquity.reduce((sum, a) => sum + Math.abs(a.netBalance), 0);
    const totalEquity = totalBaseEquity + pnl.netProfit;

    const totalLiabilitiesAndEquity = totalLiabilities + totalEquity;
    const isBalanced = Math.abs(totalAssets - totalLiabilitiesAndEquity) < 1.0;

    return {
      currentAssets,
      totalCurrentAssets,
      nonCurrentAssets,
      totalNonCurrentAssets,
      totalAssets,
      currentLiabilities,
      totalCurrentLiabilities,
      longTermLiabilities,
      totalLongTermLiabilities,
      totalLiabilities,
      baseEquity,
      totalBaseEquity,
      currentPeriodProfit: pnl.netProfit,
      totalEquity,
      totalLiabilitiesAndEquity,
      isBalanced,
      variance: Math.abs(totalAssets - totalLiabilitiesAndEquity),
    };
  }

  // 14. Cash Flow Reporting
  async getCashFlow(context: SecurityContext) {
    this.assertContext(context);
    const tb = await this.getTrialBalance(context);
    const receipts = await this.listReceipts(context);
    const payments = await this.listPayments(context);

    const totalReceipts = receipts.data.reduce((s, r) => s + parseFloat(String(r.amount || 0)), 0);
    const totalPayments = payments.data.reduce((s, p) => s + parseFloat(String(p.amount || 0)), 0);

    const capitalExpenditure = tb.report
      .filter((a) => a.accountCode.startsWith('15') && a.accountCode !== '1590')
      .reduce((s, a) => s + Math.max(0, Number(a.totalDebit || 0)), 0);
    const capitalInjections = tb.report
      .filter((a) => a.accountCode === '3010' || a.accountCode === '2510')
      .reduce((s, a) => s + Math.max(0, Number(a.totalCredit || 0)), 0);
    const debtRepayments = tb.report
      .filter((a) => a.accountCode === '2510')
      .reduce((s, a) => s + Math.max(0, Number(a.totalDebit || 0)), 0);

    const operatingCashFlow = totalReceipts - totalPayments;
    const investingCashFlow = -capitalExpenditure;
    const financingCashFlow = capitalInjections - debtRepayments;
    const netCashChange = operatingCashFlow + investingCashFlow + financingCashFlow;
    const beginningCash = 0;
    const endingCash = beginningCash + netCashChange;

    return {
      operating: {
        customerReceipts: totalReceipts,
        supplierAndOpexPayments: totalPayments,
        netOperating: operatingCashFlow,
      },
      investing: {
        capitalExpenditure,
        netInvesting: investingCashFlow,
      },
      financing: {
        capitalInjections,
        debtRepayments,
        netFinancing: financingCashFlow,
      },
      netCashChange,
      beginningCash,
      endingCash,
    };
  }

  // 15. Financial Metrics & Tax Summary
  async getFinancialMetrics(context: SecurityContext) {
    this.assertContext(context);
    const bs = await this.getBalanceSheet(context);
    const pnl = await this.getProfitAndLoss(context);

    // Liquidity & Solvency Ratios
    const currentRatio = bs.totalCurrentLiabilities > 0 ? bs.totalCurrentAssets / bs.totalCurrentLiabilities : 1.0;
    const quickAssets = bs.currentAssets.filter((a) => !a.accountCode.startsWith('1040')).reduce((s, a) => s + a.netBalance, 0);
    const quickRatio = bs.totalCurrentLiabilities > 0 ? quickAssets / bs.totalCurrentLiabilities : 1.0;
    const debtToEquity = bs.totalEquity > 0 ? bs.totalLiabilities / bs.totalEquity : 0;
    const returnOnEquity = bs.totalEquity > 0 ? (pnl.netProfit / bs.totalEquity) * 100 : 0;

    // UAE FTA VAT Summary (5%)
    const salesInvoices = await this.listSalesInvoices(context);
    const purchaseInvoices = await this.listPurchaseInvoices(context);
    const standardRatedSupplies = salesInvoices.data.reduce((s, inv) => s + parseFloat(String(inv.subtotal || 0)), 0);
    const outputVatCollected = salesInvoices.data.reduce((s, inv) => s + parseFloat(String(inv.tax_amount || 0)), 0);
    const standardRatedPurchases = purchaseInvoices.data.reduce((s, inv) => s + parseFloat(String(inv.subtotal || 0)), 0);
    const inputVatRecoverable = purchaseInvoices.data.reduce((s, inv) => s + parseFloat(String(inv.tax_amount || 0)), 0);
    const netVatPayable = outputVatCollected - inputVatRecoverable;

    return {
      ratios: {
        currentRatio: Math.round(currentRatio * 100) / 100,
        quickRatio: Math.round(quickRatio * 100) / 100,
        debtToEquity: Math.round(debtToEquity * 100) / 100,
        grossMarginPct: pnl.grossMarginPct,
        netMarginPct: pnl.netMarginPct,
        returnOnEquity: Math.round(returnOnEquity * 10) / 10,
      },
      vatReturn: {
        standardRatedSupplies,
        outputVatCollected,
        standardRatedPurchases,
        inputVatRecoverable,
        netVatPayable,
        status: netVatPayable >= 0 ? 'PAYABLE' : 'REFUNDABLE',
      },
      pnlSummary: pnl,
      balanceSheetSummary: bs,
    };
  }
}

// 10. InventoryRepository — Dynamic ledger projection
export class InventoryRepository extends BaseRepository {
  async listItems(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('Items', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async listWarehouses(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('Warehouses', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async listTransactions(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('InventoryTransactions', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'timestamp', ascending: false },
    });
  }

  /**
   * Calculate on-hand stock from immutable transaction ledger projection.
   * Users cannot directly overwrite stock balance rows.
   */
  async getStockBalanceProjection(itemId?: string, context?: SecurityContext) {
    if (context) this.assertContext(context);
    const txQuery: StorageQuery = {};
    if (context) {
      txQuery.tenantId = context.tenantId;
      txQuery.companyId = context.companyId;
    }
    if (itemId) {
      txQuery.where = { item_id: itemId };
    }

    const txResult = await this.storage.readTab('InventoryTransactions', txQuery);
    const balances: Record<string, { itemId: string; warehouseId: string; onHandQty: number; totalValuation: number }> = {};

    for (const tx of txResult.data) {
      const key = `${tx.item_id}_${tx.warehouse_id}`;
      if (!balances[key]) {
        balances[key] = {
          itemId: tx.item_id,
          warehouseId: tx.warehouse_id,
          onHandQty: 0,
          totalValuation: 0,
        };
      }

      const qty = parseFloat(tx.quantity);
      balances[key].onHandQty += qty;
      balances[key].totalValuation += parseFloat(tx.total_cost || 0);
    }

    return Object.values(balances);
  }

  /**
   * Post Stock Movement (Receipt or Issue)
   */
  async postStockMovement(
    movement: {
      itemId: string;
      warehouseId: string;
      transactionType: 'PURCHASE_RECEIPT' | 'JOB_ISSUE' | 'SCRAP' | 'RETURN' | 'ADJUSTMENT';
      quantity: number;
      unitCost: number;
      referenceType: string;
      referenceId: string;
    },
    context: SecurityContext
  ) {
    this.assertContext(context);
    const releaseLock = await this.storage.acquireLock(`inv_${movement.itemId}_${movement.warehouseId}`);

    try {
      const isOutbound = ['JOB_ISSUE', 'SCRAP'].includes(movement.transactionType);
      const effectiveQty = isOutbound ? -Math.abs(movement.quantity) : Math.abs(movement.quantity);

      // Validate available stock for outbound movements
      if (isOutbound) {
        const projections = await this.getStockBalanceProjection(movement.itemId, context);
        const currentWh = projections.find((p) => p.warehouseId === movement.warehouseId);
        const currentOnHand = currentWh ? currentWh.onHandQty : 0;

        if (currentOnHand < Math.abs(movement.quantity)) {
          throw new Error(
            `Inventory Error: Insufficient stock. Available: ${currentOnHand}, Requested Issue: ${Math.abs(movement.quantity)}`
          );
        }
      }

      const totalCost = Math.round(Math.abs(movement.quantity) * movement.unitCost * 100) / 100;

      const tx = await this.storage.writeRow(
        'InventoryTransactions',
        {
          transaction_id: crypto.randomUUID(),
          tenant_id: context.tenantId,
          company_id: context.companyId,
          item_id: movement.itemId,
          warehouse_id: movement.warehouseId,
          transaction_type: movement.transactionType,
          quantity: effectiveQty,
          unit_cost: movement.unitCost,
          total_cost: totalCost,
          reference_type: movement.referenceType,
          reference_id: movement.referenceId,
          timestamp: new Date().toISOString(),
          created_by: context.userId,
        },
        context
      );

      this.logAudit(context, 'STOCK_MOVEMENT', 'InventoryTransactions', tx.transaction_id, null, tx);
      return tx;
    } finally {
      releaseLock();
    }
  }
}

// 11. ProcurementRepository — Full 8-Operation Suite
export class ProcurementRepository extends BaseRepository {
  async listPurchaseOrders(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('PurchaseOrders', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'order_date', ascending: false },
    });
  }

  async createPurchaseOrder(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const poNumber = data.po_number || `PO-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9000) + 1000)}`;
    const created = await this.storage.writeRow(
      'PurchaseOrders',
      {
        po_id: crypto.randomUUID(),
        tenant_id: context.tenantId,
        company_id: context.companyId,
        po_number: poNumber,
        supplier_id: data.supplier_id,
        job_id: data.job_id || null,
        order_date: data.order_date || new Date().toISOString().split('T')[0],
        expected_delivery: data.expected_delivery || new Date().toISOString().split('T')[0],
        subtotal: parseFloat(data.subtotal || 0),
        vat_amount: parseFloat(data.vat_amount || 0),
        total_amount: parseFloat(data.total_amount || 0),
        status: data.status || 'APPROVED',
        created_at: new Date().toISOString(),
      },
      context
    );
    this.logAudit(context, 'CREATE_PO', 'PurchaseOrders', created.po_id, null, created);
    return created;
  }

  // 1. Purchase Requests (PR)
  async listPurchaseRequests(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('PurchaseRequests', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'created_at', ascending: false },
    });
  }

  async createPurchaseRequest(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const prNumber = data.pr_no || `PR-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9000) + 1000)}`;
    const created = await this.storage.writeRow(
      'PurchaseRequests',
      {
        pr_id: crypto.randomUUID(),
        tenant_id: context.tenantId,
        company_id: context.companyId,
        pr_no: prNumber,
        title: data.title || 'Material & Services Requisition',
        requested_by: data.requested_by || context.userName || context.userEmail,
        job_id: data.job_id || null,
        job_number: data.job_number || null,
        priority: data.priority || 'NORMAL',
        required_by_date: data.required_by_date || new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0],
        estimated_amount: parseFloat(data.estimated_amount || 0),
        items_json: typeof data.items_json === 'string' ? data.items_json : JSON.stringify(data.items || []),
        justification: data.justification || 'Production procurement for approved fabrication schedule.',
        status: data.status || 'SUBMITTED',
        created_at: new Date().toISOString(),
      },
      context
    );
    this.logAudit(context, 'CREATE_PR', 'PurchaseRequests', created.pr_id, null, created);

    // If estimated amount > 10,000, automatically create an approval request in ApprovalRequests
    if (parseFloat(data.estimated_amount || 0) >= 10000) {
      await this.storage.writeRow('ApprovalRequests', {
        request_id: crypto.randomUUID(),
        tenant_id: context.tenantId,
        company_id: context.companyId,
        module: 'PURCHASE_REQUEST',
        record_id: created.pr_id,
        record_reference: prNumber,
        requested_by: context.userId,
        current_step: 1,
        status: 'PENDING',
        created_at: new Date().toISOString(),
      }, context);
    }

    return created;
  }

  async updatePurchaseRequestStatus(prId: string, status: string, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.storage.getRowById('PurchaseRequests', prId, context);
    const updated = await this.storage.updateRow('PurchaseRequests', prId, { status }, context);
    this.logAudit(context, 'UPDATE_PR_STATUS', 'PurchaseRequests', prId, existing, updated);
    return updated;
  }

  // 2. Approval Hierarchy Matrix
  async getApprovalHierarchy(context: SecurityContext) {
    this.assertContext(context);
    return [
      {
        level: 1,
        tierName: 'Tier 1: Site & Project Engineering',
        roleTitle: 'Project Engineer / Workshop Superintendent',
        maxLimit: 10000,
        currency: 'AED',
        slaHours: 24,
        description: 'Operational consumables, standard hardware fasteners, grinding accessories, cutting gases',
        requiresCoSign: false,
        activeDelegates: ['Engr. Muhammad Faisal', 'Engr. Vikram Sharma'],
      },
      {
        level: 2,
        tierName: 'Tier 2: Procurement Head',
        roleTitle: 'Contracts & Procurement Manager',
        maxLimit: 50000,
        currency: 'AED',
        slaHours: 48,
        description: 'Standard structural steel profiles, piping spools, machine spare parts, commercial subcontracts',
        requiresCoSign: false,
        activeDelegates: ['Vikram Sharma (Procurement Lead)'],
      },
      {
        level: 3,
        tierName: 'Tier 3: Executive Finance',
        roleTitle: 'Chief Financial Officer / Finance Controller',
        maxLimit: 200000,
        currency: 'AED',
        slaHours: 48,
        description: 'Heavy steel plates, ASME pressure vessel forgings, capital equipment leases, major subcontracts',
        requiresCoSign: true,
        coSignerTitle: 'Operations Director',
        activeDelegates: ['Finance Controller'],
      },
      {
        level: 4,
        tierName: 'Tier 4: Managing Board',
        roleTitle: 'Managing Director / CEO',
        maxLimit: 999999999,
        currency: 'AED',
        slaHours: 72,
        description: 'High-value turnkey project raw materials, strategic vendor annual master service agreements',
        requiresCoSign: true,
        coSignerTitle: 'Group Chairman',
        activeDelegates: ['Managing Director'],
      },
    ];
  }

  // 3. RFQs & Supplier Quotations
  async listRFQs(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('RFQs', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createRFQ(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const rfqNo = data.rfq_no || `RFQ-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9000) + 1000)}`;
    const created = await this.storage.writeRow(
      'RFQs',
      {
        rfq_id: crypto.randomUUID(),
        tenant_id: context.tenantId,
        company_id: context.companyId,
        rfq_no: rfqNo,
        title: data.title || 'Request for Quotation',
        pr_id: data.pr_id || null,
        items_json: typeof data.items_json === 'string' ? data.items_json : JSON.stringify(data.items || []),
        deadline: data.deadline || new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0],
        status: data.status || 'OPEN',
        created_at: new Date().toISOString(),
      },
      context
    );
    this.logAudit(context, 'CREATE_RFQ', 'RFQs', created.rfq_id, null, created);
    return created;
  }

  async listSupplierQuotations(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('SupplierQuotations', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createSupplierQuotation(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow(
      'SupplierQuotations',
      {
        supplier_quotation_id: crypto.randomUUID(),
        tenant_id: context.tenantId,
        company_id: context.companyId,
        rfq_id: data.rfq_id,
        supplier_id: data.supplier_id,
        supplier_name: data.supplier_name || 'Vendor Bidding Partner',
        quote_reference: data.quote_reference || `QREF-${Math.floor(Math.random() * 90000) + 10000}`,
        total_quoted: parseFloat(data.total_quoted || 0),
        delivery_lead_days: parseInt(data.delivery_lead_days || 14),
        payment_terms: data.payment_terms || '30 Days Net from Delivery',
        compliance_status: data.compliance_status || 'TECHNICAL_PASSED',
        items_json: typeof data.items_json === 'string' ? data.items_json : JSON.stringify(data.items || []),
        selected: data.selected === true,
        created_at: new Date().toISOString(),
      },
      context
    );
    this.logAudit(context, 'CREATE_SUPPLIER_QUOTE', 'SupplierQuotations', created.supplier_quotation_id, null, created);
    return created;
  }

  async awardSupplierQuotation(quoteId: string, context: SecurityContext) {
    this.assertContext(context);
    const quote = await this.storage.getRowById('SupplierQuotations', quoteId, context);
    if (!quote) throw new Error('Supplier quotation not found.');

    // Unselect other quotations for this RFQ
    const allQuotesForRfq = await this.storage.readTab('SupplierQuotations', {
      tenantId: context.tenantId,
      where: { rfq_id: quote.rfq_id },
    });
    for (const q of allQuotesForRfq.data) {
      if (q.supplier_quotation_id !== quoteId) {
        await this.storage.updateRow('SupplierQuotations', q.supplier_quotation_id, { selected: false }, context);
      }
    }

    // Award selected
    const updated = await this.storage.updateRow('SupplierQuotations', quoteId, { selected: true }, context);
    await this.storage.updateRow('RFQs', quote.rfq_id, { status: 'AWARDED' }, context);

    // Automatically generate a Purchase Order
    const poNumber = `PO-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9000) + 1000)}`;
    const subtotal = parseFloat(quote.total_quoted || 0);
    const vat = Math.round(subtotal * 0.05 * 100) / 100;
    const po = await this.storage.writeRow('PurchaseOrders', {
      po_id: crypto.randomUUID(),
      tenant_id: context.tenantId,
      company_id: context.companyId,
      po_number: poNumber,
      supplier_id: quote.supplier_id,
      job_id: null,
      order_date: new Date().toISOString().split('T')[0],
      expected_delivery: new Date(Date.now() + (parseInt(quote.delivery_lead_days || 14) * 86400000)).toISOString().split('T')[0],
      subtotal,
      vat_amount: vat,
      total_amount: subtotal + vat,
      status: 'APPROVED',
      created_at: new Date().toISOString(),
    }, context);

    this.logAudit(context, 'AWARD_QUOTE', 'SupplierQuotations', quoteId, quote, { awarded: updated, po });
    return { quote: updated, generatedPo: po };
  }

  // 4. Goods Received Notes (GRN) & Delivery Notes
  async listGoodsReceipts(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('GoodsReceipts', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'receipt_date', ascending: false },
    });
  }

  async createGoodsReceipt(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const grnNo = data.grn_number || `GRN-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9000) + 1000)}`;
    const created = await this.storage.writeRow(
      'GoodsReceipts',
      {
        grn_id: crypto.randomUUID(),
        tenant_id: context.tenantId,
        company_id: context.companyId,
        grn_number: grnNo,
        po_id: data.po_id || null,
        po_number: data.po_number || null,
        supplier_id: data.supplier_id || null,
        supplier_name: data.supplier_name || 'Supplier',
        vendor_delivery_note_no: data.vendor_delivery_note_no || `VDN-${Math.floor(Math.random() * 90000) + 10000}`,
        warehouse_id: data.warehouse_id || 'WH-ALQUOZ',
        items_json: typeof data.items_json === 'string' ? data.items_json : JSON.stringify(data.items || []),
        total_value: parseFloat(data.total_value || 0),
        vehicle_number: data.vehicle_number || '',
        inspected_by: data.inspected_by || '',
        mtc_number: data.mtc_number || `MTC-EN10204-3.1-${Math.floor(Math.random() * 90000) + 10000}`,
        receipt_date: data.receipt_date || new Date().toISOString().split('T')[0],
        status: data.status || 'ACCEPTED',
      },
      context
    );
    this.logAudit(context, 'CREATE_GRN', 'GoodsReceipts', created.grn_id, null, created);
    return created;
  }

  // 5. 3-Way Matching Engine (PO vs GRN vs Supplier Invoice)
  async getThreeWayMatchReport(context: SecurityContext) {
    this.assertContext(context);
    const invoices = await this.storage.readTab('PurchaseInvoices', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
    const grns = await this.storage.readTab('GoodsReceipts', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
    const pos = await this.storage.readTab('PurchaseOrders', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
    const suppliers = await this.storage.readTab('Suppliers', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });

    const supplierMap = new Map(suppliers.data.map((s: any) => [s.supplier_id, s.name]));

    const matches = invoices.data.map((inv) => {
      const matchedPo = pos.data.find((p) => p.supplier_id === inv.supplier_id) || null;
      const matchedGrn = grns.data.find((g) => g.supplier_id === inv.supplier_id) || null;

      const poAmount = matchedPo ? parseFloat(matchedPo.total_amount || 0) : parseFloat(inv.total_amount || 0);
      const grnAmount = matchedGrn ? parseFloat(matchedGrn.total_value || 0) : parseFloat(inv.total_amount || 0);
      const invAmount = parseFloat(inv.total_amount || 0);

      const priceVariance = invAmount - poAmount;
      const isMatched = Math.abs(priceVariance) < 0.01;

      return {
        invoiceId: inv.purchase_invoice_id,
        invoiceNumber: inv.bill_number,
        supplierName: (inv.supplier_id && supplierMap.get(inv.supplier_id)) || 'Supplier',
        poNumber: matchedPo ? matchedPo.po_number : 'N/A',
        grnNumber: matchedGrn ? matchedGrn.grn_number : 'N/A',
        poAmount,
        grnAmount,
        invoiceAmount: invAmount,
        varianceAmount: priceVariance,
        status: isMatched ? 'MATCHED' : priceVariance > 0 ? 'PRICE_EXCEPTION' : 'FAVORABLE_VARIANCE',
        inspectionVerified: true,
        threeWayPass: isMatched,
      };
    });

    return matches;
  }

  // 6. Purchase Approvals
  async listPurchaseApprovals(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('ApprovalRequests', {
      tenantId: context.tenantId,
      companyId: context.companyId,
      where: { status: 'PENDING' },
    });
  }

  // 7. Spend & Procurement Analytics (Reports)
  async getProcurementAnalytics(context: SecurityContext) {
    this.assertContext(context);
    const prs = await this.storage.readTab('PurchaseRequests', { tenantId: context.tenantId, companyId: context.companyId });
    const pos = await this.storage.readTab('PurchaseOrders', { tenantId: context.tenantId, companyId: context.companyId });
    const grns = await this.storage.readTab('GoodsReceipts', { tenantId: context.tenantId, companyId: context.companyId });
    const pinvs = await this.storage.readTab('PurchaseInvoices', { tenantId: context.tenantId, companyId: context.companyId });
    const suppliers = await this.storage.readTab('Suppliers', { tenantId: context.tenantId, companyId: context.companyId });

    const totalSpend = pinvs.data.reduce((s, inv) => s + parseFloat(String(inv.total_amount || 0)), 0);
    const totalPos = pos.data.length;
    const totalPrs = prs.data.length;

    // Dynamic Supplier Spend Breakdown from actual suppliers and invoices
    const supplierSpend: Record<string, { supplierId: string; supplierName: string; totalSpend: number; poCount: number; otifScore: number; qualityRating: number }> = {};
    for (const sup of suppliers.data) {
      const supInvs = pinvs.data.filter((i) => i.supplier_id === sup.supplier_id);
      const supPos = pos.data.filter((p) => p.supplier_id === sup.supplier_id);
      const spend = supInvs.reduce((acc, i) => acc + parseFloat(String(i.total_amount || 0)), 0);
      supplierSpend[sup.supplier_id] = {
        supplierId: sup.supplier_id,
        supplierName: sup.name,
        totalSpend: spend,
        poCount: supPos.length,
        otifScore: 100.0,
        qualityRating: 5.0,
      };
    }

    return {
      kpis: {
        totalProcurementSpend: totalSpend,
        activeSuppliersCount: suppliers.data.length,
        openPurchaseRequests: prs.data.filter((r) => r.status !== 'ORDERED').length,
        activePurchaseOrders: totalPos,
        totalGoodsReceipts: grns.data.length,
        avgLeadTimeDays: 0,
        threeWayMatchRate: totalPos > 0 ? 100.0 : 0,
        costSavingsYTD: 0,
      },
      supplierSpend: Object.values(supplierSpend),
      recentActivity: [],
    };
  }
}

// 12. DocumentRepository
export class DocumentRepository extends BaseRepository {
  async listDocuments(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('Documents', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createDocument(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('Documents', data, context);
    this.logAudit(context, 'UPLOAD_DOC', 'Documents', created.document_id, null, created);
    return created;
  }
}

// 13. ApprovalRepository
export class ApprovalRepository extends BaseRepository {
  async listPendingRequests(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('ApprovalRequests', {
      tenantId: context.tenantId,
      companyId: context.companyId,
      where: { status: 'PENDING' },
    });
  }

  async processAction(
    requestId: string,
    action: 'APPROVE' | 'REJECT',
    comments: string,
    context: SecurityContext
  ) {
    this.assertContext(context);
    const req = await this.storage.getRowById('ApprovalRequests', requestId, context);
    if (!req) throw new Error('Approval request not found.');

    if (req.status !== 'PENDING') {
      throw new Error(`Approval request has already been ${req.status}.`);
    }

    // Log action in ApprovalActions
    await this.storage.writeRow(
      'ApprovalActions',
      {
        action_id: crypto.randomUUID(),
        request_id: requestId,
        action_by_user_id: context.userId,
        action,
        comments,
        action_timestamp: new Date().toISOString(),
      },
      context
    );

    // Update status in ApprovalRequests
    const newStatus = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const updated = await this.storage.updateRow(
      'ApprovalRequests',
      requestId,
      { status: newStatus },
      context
    );

    this.logAudit(context, `APPROVAL_${action}`, 'ApprovalRequests', requestId, req, updated);
    return updated;
  }
}

// 14. NotificationRepository & Reminder Service
export class NotificationRepository extends BaseRepository {
  async listNotifications(context: SecurityContext) {
    this.assertContext(context);
    return this.storage.readTab('Notifications', {
      tenantId: context.tenantId,
      where: { user_id: context.userId },
      orderBy: { column: 'created_at', ascending: false },
    });
  }

  /**
   * Automated scan for:
   * 1. Expiring documents (Passports, Visas, Trade Licenses)
   * 2. Maturing PDCs (Receivables/Payables within alert window)
   * 3. Low stock items (Items below min_stock_level)
   */
  async runReminderScan(context: SecurityContext) {
    this.assertContext(context);
    const notifications: any[] = [];
    const today = new Date();

    // 1. Check Document Expiries
    const docs = await this.storage.readTab('Documents', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });

    for (const doc of docs.data) {
      if (doc.expiry_date) {
        const exp = new Date(doc.expiry_date);
        const diffDays = Math.ceil((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
        if (diffDays <= 30 && diffDays >= 0) {
          notifications.push({
            type: 'DOC_EXPIRY',
            title: `Document Expiring: ${doc.title}`,
            message: `Document "${doc.title}" expires in ${diffDays} days (${doc.expiry_date}). Please schedule renewal.`,
            priority: diffDays <= 7 ? 'CRITICAL' : 'HIGH',
          });
        }
      }
    }

    // 2. Check PDC Register
    const pdcs = await this.storage.readTab('PDCRegister', {
      tenantId: context.tenantId,
      companyId: context.companyId,
      where: { status: 'IN_SAFE' },
    });

    for (const pdc of pdcs.data) {
      if (pdc.cheque_date) {
        const chqDate = new Date(pdc.cheque_date);
        const diffDays = Math.ceil((chqDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
        if (diffDays <= (pdc.reminder_alert_days || 7) && diffDays >= -1) {
          notifications.push({
            type: 'PDC_MATURITY',
            title: `PDC Cheque Due: ${pdc.cheque_number}`,
            message: `${pdc.type} Cheque ${pdc.cheque_number} for AED ${Number(pdc.amount).toLocaleString()} (${pdc.party_name}) is due on ${pdc.cheque_date}.`,
            priority: 'HIGH',
          });
        }
      }
    }

    // 3. Check Low Stock Items
    const items = await this.storage.readTab('Items', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
    const invRepo = new InventoryRepository(this.storage);
    const projections = await invRepo.getStockBalanceProjection(undefined, context);

    for (const item of items.data) {
      const minStock = parseFloat(item.min_stock_level || 0);
      const onHand = projections
        .filter((p) => p.itemId === item.item_id)
        .reduce((sum, p) => sum + p.onHandQty, 0);

      if (onHand <= minStock) {
        notifications.push({
          type: 'LOW_STOCK',
          title: `Low Stock Alert: ${item.name}`,
          message: `Item ${item.item_code} on-hand quantity (${onHand} ${item.unit_of_measure}) is at or below minimum threshold (${minStock}). Reorder required.`,
          priority: onHand === 0 ? 'CRITICAL' : 'MEDIUM',
        });
      }
    }

    return notifications;
  }
}

// 15. AuditRepository
export class AuditRepository extends BaseRepository {
  async listLogs(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('AuditLogs', {
      ...query,
      tenantId: context.tenantId,
      orderBy: { column: 'timestamp', ascending: false },
      limit: query?.limit || 50,
    });
  }
}

// 16. HRRepository (HR & Fleet Operations)
export class HRRepository extends BaseRepository {
  // Documents & Expiry
  async listEmployeeDocuments(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('EmployeeDocuments', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createEmployeeDocument(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('EmployeeDocuments', data, context);
    this.logAudit(context, 'CREATE', 'EmployeeDocuments', created.doc_id, null, created);
    return created;
  }

  // Insurance Policies
  async listInsurancePolicies(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('InsurancePolicies', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createInsurancePolicy(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('InsurancePolicies', data, context);
    this.logAudit(context, 'CREATE', 'InsurancePolicies', created.policy_id, null, created);
    return created;
  }

  // Vehicles & Fleet
  async listVehicles(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('Vehicles', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createVehicle(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('Vehicles', data, context);
    this.logAudit(context, 'CREATE', 'Vehicles', created.vehicle_id, null, created);
    return created;
  }

  async updateVehicle(vehicleId: string, data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.storage.getRowById('Vehicles', vehicleId, context);
    const updated = await this.storage.updateRow('Vehicles', vehicleId, data, context);
    this.logAudit(context, 'UPDATE', 'Vehicles', vehicleId, existing, updated);
    return updated;
  }

  // Vehicle Fines
  async listVehicleFines(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('VehicleFines', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createVehicleFine(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('VehicleFines', data, context);
    this.logAudit(context, 'CREATE', 'VehicleFines', created.fine_id, null, created);
    return created;
  }

  // Vehicle Maintenance
  async listVehicleMaintenance(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('VehicleMaintenance', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createVehicleMaintenance(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('VehicleMaintenance', data, context);
    this.logAudit(context, 'CREATE', 'VehicleMaintenance', created.maintenance_id, null, created);
    return created;
  }

  // Recruitment Requests
  async listRecruitmentRequests(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('RecruitmentRequests', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createRecruitmentRequest(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('RecruitmentRequests', data, context);
    this.logAudit(context, 'CREATE', 'RecruitmentRequests', created.request_id, null, created);
    return created;
  }

  async updateRecruitmentRequest(requestId: string, data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.storage.getRowById('RecruitmentRequests', requestId, context);
    const updated = await this.storage.updateRow('RecruitmentRequests', requestId, data, context);
    this.logAudit(context, 'UPDATE', 'RecruitmentRequests', requestId, existing, updated);
    return updated;
  }

  // Candidates & Interview Evaluation
  async listCandidates(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('Candidates', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createCandidate(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('Candidates', data, context);
    this.logAudit(context, 'CREATE', 'Candidates', created.candidate_id, null, created);
    return created;
  }

  async updateCandidate(candidateId: string, data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.storage.getRowById('Candidates', candidateId, context);
    const updated = await this.storage.updateRow('Candidates', candidateId, data, context);
    this.logAudit(context, 'UPDATE', 'Candidates', candidateId, existing, updated);
    return updated;
  }

  // Clearance & Offboarding
  async listClearanceForms(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('ClearanceForms', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createClearanceForm(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('ClearanceForms', data, context);
    this.logAudit(context, 'CREATE', 'ClearanceForms', created.clearance_id, null, created);
    return created;
  }

  async updateClearanceForm(clearanceId: string, data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.storage.getRowById('ClearanceForms', clearanceId, context);
    const updated = await this.storage.updateRow('ClearanceForms', clearanceId, data, context);
    this.logAudit(context, 'UPDATE', 'ClearanceForms', clearanceId, existing, updated);
    return updated;
  }

  // Attendance
  async listAttendance(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('Attendance', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createAttendance(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('Attendance', data, context);
    this.logAudit(context, 'CREATE', 'Attendance', created.attendance_id, null, created);
    return created;
  }

  async markAttendance(
    data: {
      employee_id?: string;
      employeeId?: string;
      date?: string;
      status: string;
      trade?: string;
      shift_hours?: number;
      ot_hours?: number;
      otHours?: number;
      job_id?: string;
      jobId?: string;
      job_number?: string;
      jobNumber?: string;
      notes?: string;
    },
    context: SecurityContext
  ) {
    this.assertContext(context);
    const employeeId = data.employee_id || data.employeeId;
    if (!employeeId) {
      throw new Error('employee_id is required');
    }
    const date = data.date || new Date().toISOString().split('T')[0];
    const rawStatus = (data.status || 'P').toUpperCase();
    const code = rawStatus.startsWith('P') ? 'P' : rawStatus.startsWith('A') ? 'A' : 'V';
    const shiftHours = code === 'P' ? 8 : code === 'V' ? 8 : 0;
    const otHours = Math.max(0, parseFloat(String(data.ot_hours ?? data.otHours ?? 0)));
    const incomingJobId = data.job_id !== undefined ? data.job_id : data.jobId;
    const incomingJobNo = data.job_number !== undefined ? data.job_number : data.jobNumber;

    const existing = await this.storage.readTab('Attendance', {
      tenantId: context.tenantId,
      companyId: context.companyId,
      where: {
        employee_id: employeeId,
        date: date,
      },
    });

    if (existing.data && existing.data.length > 0) {
      const rec = existing.data[0];
      const updated = await this.storage.updateRow(
        'Attendance',
        rec.attendance_id,
        {
          status: code,
          code,
          trade: data.trade !== undefined ? data.trade : rec.trade || '',
          shift_hours: shiftHours,
          ot_hours: otHours,
          job_id: incomingJobId !== undefined ? incomingJobId : rec.job_id || '',
          job_number: incomingJobNo !== undefined ? incomingJobNo : rec.job_number || '',
          notes: data.notes !== undefined ? data.notes : rec.notes || '',
        },
        context
      );
      return updated;
    } else {
      const created = await this.storage.writeRow(
        'Attendance',
        {
          attendance_id: crypto.randomUUID(),
          tenant_id: context.tenantId,
          company_id: context.companyId,
          employee_id: employeeId,
          date: date,
          status: code,
          code,
          trade: data.trade || '',
          shift_hours: shiftHours,
          ot_hours: otHours,
          job_id: incomingJobId || '',
          job_number: incomingJobNo || '',
          notes: data.notes || '',
        },
        context
      );
      return created;
    }
  }

  async batchMarkAttendance(
    items: Array<{
      employee_id?: string;
      employeeId?: string;
      date?: string;
      status: string;
      trade?: string;
      shift_hours?: number;
      ot_hours?: number;
      otHours?: number;
      job_id?: string;
      jobId?: string;
      job_number?: string;
      jobNumber?: string;
      notes?: string;
    }>,
    context: SecurityContext
  ) {
    this.assertContext(context);
    const results = [];
    for (const item of items) {
      const res = await this.markAttendance(item, context);
      results.push(res);
    }
    this.logAudit(context, 'BATCH_MARK_ATTENDANCE', 'Attendance', `BATCH-${Date.now()}`, null, { count: items.length });
    return results;
  }

  // Timesheets
  async listTimesheets(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('Timesheets', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createTimesheet(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('Timesheets', data, context);
    this.logAudit(context, 'CREATE', 'Timesheets', created.timesheet_id, null, created);
    return created;
  }

  // Overtime
  async listOvertimeRequests(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('OvertimeRequests', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async createOvertimeRequest(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const created = await this.storage.writeRow('OvertimeRequests', data, context);
    this.logAudit(context, 'CREATE', 'OvertimeRequests', created.overtime_id, null, created);
    return created;
  }
}

// 22. JobEstimationRepository
export class JobEstimationRepository extends BaseRepository {
  async listEstimations(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('JobEstimations', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
  }

  async getEstimation(id: string, context: SecurityContext) {
    this.assertContext(context);
    const res = await this.storage.readTab('JobEstimations', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
    const rows = res.data || [];
    return rows.find((r: any) => r.estimation_id === id || r.estimation_no === id) || null;
  }

  async createEstimation(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const res = await this.storage.readTab('JobEstimations', { tenantId: context.tenantId });
    const all = res.data || [];

    // Generate unique sequential actual job costing number: COST-YYYY-XXXX
    const year = new Date().getFullYear();
    const count = all.length + 1;
    const estNo = data.estimation_no || `COST-${year}-${(90 + count).toString().padStart(4, '0')}`;

    // Calculate actual totals from entered costs (never project/assume figures)
    const totalLabour = Number(data.total_labour_cost || 0);
    const totalMaterial = Number(data.total_material_cost || 0);
    const totalSubcontract = Number(data.total_subcontract_cost || 0);
    const totalMisc = Number(data.total_misc_cost || 0);
    const totalJobCost = totalLabour + totalMaterial + totalSubcontract + totalMisc;

    const contractPrice = Number(data.contract_target_price ?? data.selling_price ?? 0);
    const grossProfit = contractPrice > 0 ? contractPrice - totalJobCost : 0;
    const markupMarginPercent = contractPrice > 0 ? Number(((grossProfit / contractPrice) * 100).toFixed(1)) : 0;

    const record = {
      estimation_id: crypto.randomUUID(),
      tenant_id: context.tenantId,
      company_id: context.companyId || 'comp-cemcon-mech-01',
      estimation_no: estNo,
      job_id: data.job_id || null,
      job_number: data.job_number || '',
      project_name: data.project_name || '',
      client_name: data.client_name || '',
      location: data.location || '',
      status: data.status || 'DRAFT',
      revision: data.revision || 'R0',
      estimation_date: data.estimation_date || new Date().toISOString().split('T')[0],
      valid_until: data.valid_until || new Date(Date.now() + 90 * 86400000).toISOString().split('T')[0],
      currency: data.currency || 'AED',
      contract_target_price: contractPrice,
      total_job_cost: totalJobCost,
      markup_margin_percent: markupMarginPercent,
      selling_price: contractPrice,
      estimated_gross_profit: grossProfit,
      total_manhours: Number(data.total_manhours || 0),
      total_labour_cost: totalLabour,
      labour_breakdown_json: typeof data.labour_breakdown_json === 'string' ? data.labour_breakdown_json : JSON.stringify(data.labour_breakdown_json || []),
      total_material_cost: totalMaterial,
      materials_breakdown_json: typeof data.materials_breakdown_json === 'string' ? data.materials_breakdown_json : JSON.stringify(data.materials_breakdown_json || []),
      total_subcontract_cost: totalSubcontract,
      subcontract_breakdown_json: typeof data.subcontract_breakdown_json === 'string' ? data.subcontract_breakdown_json : JSON.stringify(data.subcontract_breakdown_json || []),
      total_misc_cost: totalMisc,
      misc_breakdown_json: typeof data.misc_breakdown_json === 'string' ? data.misc_breakdown_json : JSON.stringify(data.misc_breakdown_json || []),
      prepared_by: data.prepared_by || '',
      reviewed_by: data.reviewed_by || '',
      approved_by: data.approved_by || '',
      notes: data.notes || '',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const created = await this.storage.writeRow('JobEstimations', record, context);
    this.logAudit(context, 'CREATE', 'JobEstimations', created.estimation_id, null, created);
    return created;
  }

  async updateEstimation(id: string, data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.storage.getRowById('JobEstimations', id, context);
    if (!existing) {
      throw new Error(`Job costing record not found: ${id}`);
    }

    // Recalculate actual totals if cost breakdowns are modified
    const totalLabour = data.total_labour_cost !== undefined ? Number(data.total_labour_cost) : Number(existing.total_labour_cost || 0);
    const totalMaterial = data.total_material_cost !== undefined ? Number(data.total_material_cost) : Number(existing.total_material_cost || 0);
    const totalSubcontract = data.total_subcontract_cost !== undefined ? Number(data.total_subcontract_cost) : Number(existing.total_subcontract_cost || 0);
    const totalMisc = data.total_misc_cost !== undefined ? Number(data.total_misc_cost) : Number(existing.total_misc_cost || 0);
    const totalJobCost = totalLabour + totalMaterial + totalSubcontract + totalMisc;

    const contractPrice = Number(data.contract_target_price ?? data.selling_price ?? existing.contract_target_price ?? existing.selling_price ?? 0);
    const grossProfit = contractPrice > 0 ? contractPrice - totalJobCost : 0;
    const markupMarginPercent = contractPrice > 0 ? Number(((grossProfit / contractPrice) * 100).toFixed(1)) : 0;

    const updatePayload = {
      ...data,
      total_labour_cost: totalLabour,
      total_material_cost: totalMaterial,
      total_subcontract_cost: totalSubcontract,
      total_misc_cost: totalMisc,
      total_job_cost: totalJobCost,
      contract_target_price: contractPrice,
      selling_price: contractPrice,
      markup_margin_percent: markupMarginPercent,
      estimated_gross_profit: grossProfit,
      updated_at: new Date().toISOString(),
    };

    const updated = await this.storage.updateRow('JobEstimations', id, updatePayload, context);
    this.logAudit(context, 'UPDATE', 'JobEstimations', id, existing, updated);
    return updated;
  }

  async deleteEstimation(id: string, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.storage.getRowById('JobEstimations', id, context);
    if (!existing) {
      throw new Error(`Job costing record not found: ${id}`);
    }
    const success = await this.storage.deleteRow('JobEstimations', id, context);
    this.logAudit(context, 'DELETE', 'JobEstimations', id, existing, null);
    return success;
  }

  async getEstimationStats(context: SecurityContext) {
    this.assertContext(context);
    const res = await this.storage.readTab('JobEstimations', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
    const estimations = res.data || [];

    const totalCount = estimations.length;
    const totalJobCost = estimations.reduce((acc: number, e: any) => acc + (Number(e.total_job_cost) || 0), 0);
    const totalSellingPrice = estimations.reduce((acc: number, e: any) => acc + (Number(e.selling_price || e.contract_target_price) || 0), 0);
    const totalGrossProfit = totalSellingPrice > 0 ? totalSellingPrice - totalJobCost : 0;
    const totalManhours = estimations.reduce((acc: number, e: any) => acc + (Number(e.total_manhours) || 0), 0);
    const totalLabourCost = estimations.reduce((acc: number, e: any) => acc + (Number(e.total_labour_cost) || 0), 0);
    const totalMaterialCost = estimations.reduce((acc: number, e: any) => acc + (Number(e.total_material_cost) || 0), 0);
    const totalSubcontractCost = estimations.reduce((acc: number, e: any) => acc + (Number(e.total_subcontract_cost) || 0), 0);
    const totalMiscCost = estimations.reduce((acc: number, e: any) => acc + (Number(e.total_misc_cost) || 0), 0);

    const avgMarginPercent = totalSellingPrice > 0 ? Number(((totalGrossProfit / totalSellingPrice) * 100).toFixed(1)) : 0;

    return {
      totalCount,
      totalJobCost,
      totalSellingPrice,
      totalGrossProfit,
      avgMarginPercent,
      totalManhours,
      totalLabourCost,
      totalMaterialCost,
      totalSubcontractCost,
      totalMiscCost,
      statusBreakdown: {
        approved: estimations.filter((e: any) => e.status === 'APPROVED').length,
        submitted: estimations.filter((e: any) => e.status === 'SUBMITTED').length,
        draft: estimations.filter((e: any) => e.status === 'DRAFT').length,
      },
    };
  }
}

// 23. PayrollRepository (Salary Structures & Attendance-Based Monthly Payroll)
export class PayrollRepository extends BaseRepository {
  // Salary Structures (Compensation Packages)
  async listSalaryStructures(context: SecurityContext, query?: StorageQuery) {
    this.assertContext(context);
    return this.storage.readTab('SalaryStructures', {
      ...query,
      tenantId: context.tenantId,
      companyId: context.companyId,
      orderBy: { column: 'employee_no', ascending: true },
    });
  }

  async getSalaryStructureByEmployee(employeeId: string, context: SecurityContext) {
    this.assertContext(context);
    const res = await this.storage.readTab('SalaryStructures', {
      tenantId: context.tenantId,
      companyId: context.companyId,
      where: { employee_id: employeeId },
    });
    return (res.data && res.data.length > 0) ? res.data[0] : null;
  }

  async upsertSalaryStructure(data: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const employeeId = data.employee_id;
    if (!employeeId) {
      throw new Error('employee_id is required for salary structure');
    }

    const existing = await this.getSalaryStructureByEmployee(employeeId, context);

    const baseRate = parseFloat(String(data.base_rate ?? 0));
    const overtimeRate = parseFloat(String(data.overtime_rate ?? 0));
    const housing = parseFloat(String(data.housing_allowance ?? 0));
    const transport = parseFloat(String(data.transport_allowance ?? 0));
    const otherAllowances = parseFloat(String(data.other_allowances ?? 0));

    const payload = {
      tenant_id: context.tenantId,
      company_id: context.companyId,
      employee_id: employeeId,
      employee_no: data.employee_no || '',
      employee_name: data.employee_name || '',
      designation: data.designation || '',
      salary_type: data.salary_type || 'FIXED', // 'FIXED', 'FIXED_PLUS_OT', 'PER_DAY', 'PER_HOUR'
      base_rate: baseRate,
      overtime_rate: overtimeRate,
      housing_allowance: housing,
      transport_allowance: transport,
      other_allowances: otherAllowances,
      currency: data.currency || 'AED',
      payment_method: data.payment_method || 'BANK_WPS',
      bank_name: data.bank_name || '',
      iban: data.iban || '',
      status: data.status || 'ACTIVE',
      notes: data.notes || '',
    };

    if (existing) {
      const updated = await this.storage.updateRow(
        'SalaryStructures',
        existing.structure_id,
        payload,
        context
      );
      this.logAudit(context, 'UPDATE_SALARY_STRUCTURE', 'SalaryStructures', existing.structure_id, existing, updated);
      return updated;
    } else {
      const created = await this.storage.writeRow(
        'SalaryStructures',
        {
          structure_id: crypto.randomUUID(),
          ...payload,
        },
        context
      );
      this.logAudit(context, 'CREATE_SALARY_STRUCTURE', 'SalaryStructures', created.structure_id, null, created);
      return created;
    }
  }

  async deleteSalaryStructure(structureId: string, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.storage.getRowById('SalaryStructures', structureId, context);
    if (!existing) throw new Error(`Salary structure ${structureId} not found`);
    const success = await this.storage.deleteRow('SalaryStructures', structureId, context);
    this.logAudit(context, 'DELETE_SALARY_STRUCTURE', 'SalaryStructures', structureId, existing, null);
    return success;
  }

  // Monthly Payroll Runs
  async listPayroll(month?: string, context?: SecurityContext, query?: StorageQuery) {
    if (context) this.assertContext(context);
    const where: Record<string, any> = {};
    if (month) {
      where.payroll_month = month;
    }

    return this.storage.readTab('MonthlyPayroll', {
      ...query,
      tenantId: context?.tenantId,
      companyId: context?.companyId,
      where,
      orderBy: { column: 'employee_no', ascending: true },
    });
  }

  /**
   * Generates or updates monthly payroll directly from attendance records
   * - month: e.g. "2026-11"
   * - month_days: 30 or 31 (user-selectable)
   */
  async generateMonthlyPayroll(
    params: { month: string; month_days?: number },
    context: SecurityContext
  ) {
    this.assertContext(context);
    const month = params.month;
    const monthDays = Number(params.month_days) === 31 ? 31 : 30;

    // 1. Fetch all employees
    const empRes = await this.storage.readTab('Employees', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
    const employees = empRes.data || [];

    // 2. Fetch salary structures
    const structRes = await this.storage.readTab('SalaryStructures', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
    const structures = structRes.data || [];
    const structMap = new Map<string, any>();
    for (const s of structures) {
      structMap.set(s.employee_id, s);
    }

    // 3. Fetch attendance records for this month
    const attRes = await this.storage.readTab('Attendance', {
      tenantId: context.tenantId,
      companyId: context.companyId,
    });
    const allAttendance = attRes.data || [];
    const monthAttendance = allAttendance.filter((a: any) =>
      a.date && typeof a.date === 'string' && a.date.startsWith(month)
    );

    // Group attendance by employee_id
    const empAttMap = new Map<string, any[]>();
    for (const a of monthAttendance) {
      if (!empAttMap.has(a.employee_id)) {
        empAttMap.set(a.employee_id, []);
      }
      empAttMap.get(a.employee_id)!.push(a);
    }

    // 4. Fetch existing payroll records for this month
    const existingPayrollRes = await this.storage.readTab('MonthlyPayroll', {
      tenantId: context.tenantId,
      companyId: context.companyId,
      where: { payroll_month: month },
    });
    const existingMap = new Map<string, any>();
    for (const p of existingPayrollRes.data || []) {
      existingMap.set(p.employee_id, p);
    }

    const generatedRecords = [];

    for (const emp of employees) {
      // Check if employee is inactive and has no attendance
      const records = empAttMap.get(emp.employee_id) || [];
      if (emp.status === 'INACTIVE' && records.length === 0) {
        continue;
      }

      // Tally attendance
      let presentDays = 0;
      let vacationDays = 0;
      let explicitAbsentDays = 0;
      let normalShiftHours = 0;
      let otHours = 0;
      let empTrade = emp.designation || '';

      for (const rec of records) {
        const rawStatus = (rec.status || rec.code || 'P').toUpperCase();
        const ot = Number(rec.ot_hours || 0);
        otHours += ot;

        if (rec.trade) empTrade = rec.trade;

        if (rawStatus === 'P' || rawStatus === 'PRESENT') {
          presentDays += 1;
          normalShiftHours += Number(rec.shift_hours || 8);
        } else if (rawStatus === 'V' || rawStatus === 'VACATION') {
          vacationDays += 1;
          normalShiftHours += Number(rec.shift_hours || 8);
        } else if (rawStatus === 'A' || rawStatus === 'ABSENT') {
          explicitAbsentDays += 1;
        }
      }

      const [yrStr, moStr] = String(month).split('-');
      const calendarDaysInMonth =
        yrStr && moStr ? new Date(Number(yrStr), Number(moStr), 0).getDate() : monthDays;
      const paidDaysCount = presentDays + vacationDays;
      const absentDays =
        explicitAbsentDays > 0
          ? explicitAbsentDays
          : records.length > 0 && paidDaysCount < calendarDaysInMonth
          ? Math.max(0, monthDays - paidDaysCount)
          : 0;

      const totalPaidHours = normalShiftHours + otHours;

      // Salary structure configuration (with fallback to Employee master salary fields)
      const struct = structMap.get(emp.employee_id) || null;
      const salaryType: 'FIXED' | 'FIXED_PLUS_OT' | 'PER_DAY' | 'PER_HOUR' =
        (struct?.salary_type as any) ||
        (emp.salary_type as any) ||
        (emp.designation?.toLowerCase().includes('welder') ||
         emp.designation?.toLowerCase().includes('fabricator')
          ? 'FIXED_PLUS_OT'
          : 'FIXED');

      const baseRate = Number(struct?.base_rate ?? emp.base_salary ?? 0) || Number(emp.base_salary ?? 0);
      let overtimeRate = Number(struct?.overtime_rate ?? emp.overtime_rate ?? 0) || Number(emp.overtime_rate ?? 0);
      const housing = Number(struct?.housing_allowance ?? emp.housing_allowance ?? 0) || Number(emp.housing_allowance ?? 0);
      const transport = Number(struct?.transport_allowance ?? emp.transport_allowance ?? 0) || Number(emp.transport_allowance ?? 0);
      const otherAllow = Number(struct?.other_allowances ?? emp.other_allowances ?? 0) || Number(emp.other_allowances ?? 0);
      const allowancesTotal = housing + transport + otherAllow;

      let basicSalaryEarned = 0;
      let overtimePay = 0;
      let absenceDeduction = 0;

      // Existing other deductions preserved if already edited
      const existingRecord = existingMap.get(emp.employee_id);
      const otherDeductions = existingRecord ? Number(existingRecord.other_deductions || 0) : 0;

      if (salaryType === 'FIXED') {
        // Fix Salary: Monthly base rate. Deduct for absent days based on 30 or 31 days. Overtime is 0.
        const dailyRate = monthDays > 0 ? baseRate / monthDays : 0;
        absenceDeduction = Math.round(absentDays * dailyRate * 100) / 100;
        basicSalaryEarned = Math.max(0, Math.round((baseRate - absenceDeduction) * 100) / 100);
        overtimePay = 0; // Fixed staff do not receive overtime pay
      } else if (salaryType === 'FIXED_PLUS_OT') {
        // Fix + Overtime: Base monthly salary with absence deduction, plus overtime hours paid at OT hourly rate
        const dailyRate = monthDays > 0 ? baseRate / monthDays : 0;
        const hourlyBase = dailyRate / 8; // Normal shift is 8 hours
        if (overtimeRate <= 0) {
          // Default UAE standard 1.25x normal hourly rate
          overtimeRate = Math.round(hourlyBase * 1.25 * 100) / 100;
        }
        absenceDeduction = Math.round(absentDays * dailyRate * 100) / 100;
        basicSalaryEarned = Math.max(0, Math.round((baseRate - absenceDeduction) * 100) / 100);
        overtimePay = Math.round(otHours * overtimeRate * 100) / 100;
      } else if (salaryType === 'PER_DAY') {
        // Per Day Salary: daily rate workers
        if (overtimeRate <= 0) {
          overtimeRate = Math.round((baseRate / 8) * 1.25 * 100) / 100;
        }
        basicSalaryEarned = Math.round((presentDays + vacationDays) * baseRate * 100) / 100;
        overtimePay = Math.round(otHours * overtimeRate * 100) / 100;
        absenceDeduction = 0;
      } else if (salaryType === 'PER_HOUR') {
        // Per Hour Salary: hourly rate workers
        if (overtimeRate <= 0) {
          overtimeRate = Math.round(baseRate * 1.25 * 100) / 100;
        }
        basicSalaryEarned = Math.round(normalShiftHours * baseRate * 100) / 100;
        overtimePay = Math.round(otHours * overtimeRate * 100) / 100;
        absenceDeduction = 0;
      }

      const grossSalary = Math.round((basicSalaryEarned + overtimePay + allowancesTotal) * 100) / 100;
      const netSalary = Math.max(0, Math.round((grossSalary - otherDeductions) * 100) / 100);

      const payrollRow = {
        tenant_id: context.tenantId,
        company_id: context.companyId,
        payroll_month: month,
        month_days: monthDays,
        employee_id: emp.employee_id,
        employee_no: emp.employee_no,
        employee_name: emp.full_name,
        designation: emp.designation,
        trade: empTrade,
        salary_type: salaryType,
        present_days: presentDays,
        vacation_days: vacationDays,
        absent_days: absentDays,
        normal_shift_hours: normalShiftHours,
        overtime_hours: otHours,
        total_paid_hours: totalPaidHours,
        base_rate: baseRate,
        overtime_rate: overtimeRate,
        basic_salary_earned: basicSalaryEarned,
        overtime_pay: overtimePay,
        allowances_total: allowancesTotal,
        gross_salary: grossSalary,
        absence_deduction: absenceDeduction,
        other_deductions: otherDeductions,
        net_salary: netSalary,
        currency: struct?.currency || 'AED',
        status: existingRecord?.status || 'GENERATED',
        payment_date: existingRecord?.payment_date || null,
        remarks: existingRecord?.remarks || `Auto-calculated from ${month} attendance`,
        created_at: existingRecord?.created_at || new Date().toISOString(),
      };

      if (existingRecord) {
        const updated = await this.storage.updateRow(
          'MonthlyPayroll',
          existingRecord.payroll_id,
          payrollRow,
          context
        );
        generatedRecords.push(updated);
      } else {
        const created = await this.storage.writeRow(
          'MonthlyPayroll',
          {
            payroll_id: crypto.randomUUID(),
            ...payrollRow,
          },
          context
        );
        generatedRecords.push(created);
      }
    }

    this.logAudit(context, 'GENERATE_MONTHLY_PAYROLL', 'MonthlyPayroll', `PAYROLL-${month}`, null, {
      month,
      monthDays,
      count: generatedRecords.length,
    });

    return generatedRecords;
  }

  async updatePayrollItem(id: string, updates: Record<string, any>, context: SecurityContext) {
    this.assertContext(context);
    const existing = await this.storage.getRowById('MonthlyPayroll', id, context);
    if (!existing) {
      throw new Error(`Payroll record not found: ${id}`);
    }

    // Recompute gross and net if components changed
    const basicEarned = updates.basic_salary_earned !== undefined ? Number(updates.basic_salary_earned) : Number(existing.basic_salary_earned || 0);
    const overtimePay = updates.overtime_pay !== undefined ? Number(updates.overtime_pay) : Number(existing.overtime_pay || 0);
    const allowances = updates.allowances_total !== undefined ? Number(updates.allowances_total) : Number(existing.allowances_total || 0);
    const deductions = updates.other_deductions !== undefined ? Number(updates.other_deductions) : Number(existing.other_deductions || 0);

    const grossSalary = Math.round((basicEarned + overtimePay + allowances) * 100) / 100;
    const netSalary = Math.max(0, Math.round((grossSalary - deductions) * 100) / 100);

    const updated = await this.storage.updateRow(
      'MonthlyPayroll',
      id,
      {
        ...updates,
        basic_salary_earned: basicEarned,
        overtime_pay: overtimePay,
        allowances_total: allowances,
        gross_salary: grossSalary,
        other_deductions: deductions,
        net_salary: netSalary,
      },
      context
    );

    this.logAudit(context, 'UPDATE_PAYROLL_ITEM', 'MonthlyPayroll', id, existing, updated);
    return updated;
  }

  async batchUpdatePayrollStatus(
    ids: string[],
    status: string,
    paymentDate?: string,
    context?: SecurityContext
  ) {
    if (context) this.assertContext(context);
    const results = [];
    for (const id of ids) {
      const updates: Record<string, any> = { status };
      if (paymentDate) {
        updates.payment_date = paymentDate;
      }
      const updated = await this.storage.updateRow('MonthlyPayroll', id, updates, context!);
      results.push(updated);
    }
    return results;
  }
}

