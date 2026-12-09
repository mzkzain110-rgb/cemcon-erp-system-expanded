import React, { useState, useEffect } from 'react';
import {
  UserCheck,
  ShieldCheck,
  Banknote,
  X,
  AlertCircle,
  Loader2,
  Save,
} from 'lucide-react';

interface EmployeeFormModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  employee?: any | null;
  departments: any[];
  onClose: () => void;
  onSaved: (savedEmployee: any, mode: 'create' | 'edit') => void;
}

export const EmployeeFormModal: React.FC<EmployeeFormModalProps> = ({
  isOpen,
  mode,
  employee = null,
  departments,
  onClose,
  onSaved,
}) => {
  const [employeeNo, setEmployeeNo] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE' | 'PROBATION' | 'ON_LEAVE' | 'TERMINATED'>('ACTIVE');
  const [fullName, setFullName] = useState('');
  const [designation, setDesignation] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [joiningDate, setJoiningDate] = useState(new Date().toISOString().split('T')[0]);
  const [profilePhoto, setProfilePhoto] = useState('');

  // Salary Setup Fields
  const [salaryType, setSalaryType] = useState<'FIXED' | 'FIXED_PLUS_OT' | 'PER_DAY' | 'PER_HOUR'>('FIXED');
  const [baseSalary, setBaseSalary] = useState<string>('');
  const [overtimeRate, setOvertimeRate] = useState<string>('0');
  const [housingAllowance, setHousingAllowance] = useState<string>('0');
  const [transportAllowance, setTransportAllowance] = useState<string>('0');
  const [otherAllowances, setOtherAllowances] = useState<string>('0');

  // Passport Identification Fields
  const [passportNo, setPassportNo] = useState('');
  const [nationality, setNationality] = useState('');
  const [passportExpiry, setPassportExpiry] = useState('');
  const [passportIssue, setPassportIssue] = useState('');
  const [passportPlace, setPassportPlace] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    if (mode === 'edit' && employee) {
      setEmployeeNo(employee.employee_no || '');
      setDepartmentId(employee.department_id || '');
      setStatus((employee.status as any) || 'ACTIVE');
      setFullName(employee.full_name || '');
      setDesignation(employee.designation || '');
      setEmail(employee.email || '');
      setPhone(employee.phone || '');
      setJoiningDate(employee.joining_date || new Date().toISOString().split('T')[0]);
      setProfilePhoto(employee.profile_photo || '');

      setSalaryType((employee.salary_type as any) || 'FIXED');
      setBaseSalary(employee.base_salary !== undefined && employee.base_salary !== null ? String(employee.base_salary) : '0');
      setOvertimeRate(employee.overtime_rate !== undefined && employee.overtime_rate !== null ? String(employee.overtime_rate) : '0');
      setHousingAllowance(employee.housing_allowance !== undefined && employee.housing_allowance !== null ? String(employee.housing_allowance) : '0');
      setTransportAllowance(employee.transport_allowance !== undefined && employee.transport_allowance !== null ? String(employee.transport_allowance) : '0');
      setOtherAllowances(employee.other_allowances !== undefined && employee.other_allowances !== null ? String(employee.other_allowances) : '0');

      setPassportNo(employee.passport_no || '');
      setNationality(employee.nationality || employee.passport_country || '');
      setPassportExpiry(employee.passport_expiry_date || '');
      setPassportIssue(employee.passport_issue_date || '');
      setPassportPlace(employee.passport_place_of_issue || '');
    } else {
      setEmployeeNo('');
      setDepartmentId(departments[0]?.department_id || '');
      setStatus('ACTIVE');
      setFullName('');
      setDesignation('');
      setEmail('');
      setPhone('');
      setJoiningDate(new Date().toISOString().split('T')[0]);
      setProfilePhoto('');

      setSalaryType('FIXED');
      setBaseSalary('');
      setOvertimeRate('0');
      setHousingAllowance('0');
      setTransportAllowance('0');
      setOtherAllowances('0');

      setPassportNo('');
      setNationality('');
      setPassportExpiry('');
      setPassportIssue('');
      setPassportPlace('');
    }
  }, [isOpen, mode, employee, departments]);

  if (!isOpen) return null;

  const numericBase = Math.max(0, parseFloat(baseSalary || '0') || 0);
  const numericAllow =
    Math.max(0, parseFloat(housingAllowance || '0') || 0) +
    Math.max(0, parseFloat(transportAllowance || '0') || 0) +
    Math.max(0, parseFloat(otherAllowances || '0') || 0);
  const isMonthlyType = salaryType === 'FIXED' || salaryType === 'FIXED_PLUS_OT';
  const daily30 = isMonthlyType && numericBase > 0 ? numericBase / 30 : 0;
  const daily31 = isMonthlyType && numericBase > 0 ? numericBase / 31 : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!employeeNo.trim() || !fullName.trim() || !designation.trim() || !departmentId || !email.trim()) {
      setErrorMsg('Please fill all required fields: Employee ID, Department, Full Legal Name, Designation, and Official Email.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        employee_no: employeeNo.trim().toUpperCase(),
        full_name: fullName.trim(),
        designation: designation.trim(),
        department_id: departmentId,
        email: email.trim(),
        phone: phone.trim(),
        joining_date: joiningDate,
        profile_photo: profilePhoto.trim(),
        status,
        passport_no: passportNo.trim().toUpperCase(),
        passport_expiry_date: passportExpiry || null,
        passport_issue_date: passportIssue || null,
        passport_country: nationality.trim(),
        passport_place_of_issue: passportPlace.trim(),
        nationality: nationality.trim(),
        salary_type: salaryType,
        base_salary: Math.max(0, parseFloat(baseSalary || '0') || 0),
        overtime_rate: Math.max(0, parseFloat(overtimeRate || '0') || 0),
        housing_allowance: Math.max(0, parseFloat(housingAllowance || '0') || 0),
        transport_allowance: Math.max(0, parseFloat(transportAllowance || '0') || 0),
        other_allowances: Math.max(0, parseFloat(otherAllowances || '0') || 0),
        currency: 'AED',
      };

      const url = mode === 'edit' && employee?.employee_id
        ? `/api/employees/${employee.employee_id}`
        : '/api/employees';
      const method = mode === 'edit' ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Failed to ${mode === 'edit' ? 'update' : 'register'} employee.`);
      }

      const saved = await res.json();
      onSaved(saved, mode);
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'Operation failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
      <div className="relative w-full max-w-2xl max-h-[92vh] overflow-y-auto bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-6">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <UserCheck className="h-5 w-5 text-indigo-400" />
              {mode === 'edit' ? `Edit Employee: ${employee?.full_name || employee?.employee_no}` : 'Register Enterprise Personnel'}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {mode === 'edit'
                ? 'Update personal info, department, passport compliance, or monthly salary rate.'
                : 'Add personnel master record, compensation rate (for 30/31-day attendance payroll), and passport details.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="h-4 w-4 flex-shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {/* Basic Identification */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">Employee ID Number *</label>
              <input
                type="text"
                required
                placeholder="e.g. EMP-1012"
                value={employeeNo}
                onChange={(e) => setEmployeeNo(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 focus:ring-1 focus:ring-blue-500 font-mono uppercase"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">Assigned Department *</label>
              <select
                required
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 focus:ring-1 focus:ring-blue-500"
              >
                <option value="">Select Department...</option>
                {departments.map((d) => (
                  <option key={d.department_id} value={d.department_id}>
                    {d.name} ({d.code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">Employee Status *</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
                className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 font-semibold focus:ring-1 focus:ring-blue-500"
              >
                <option value="ACTIVE" className="text-emerald-400 font-bold">Active</option>
                <option value="INACTIVE" className="text-rose-400 font-bold">Inactive</option>
                <option value="PROBATION" className="text-amber-400">Probation</option>
                <option value="ON_LEAVE" className="text-blue-400">On Leave</option>
                <option value="TERMINATED" className="text-slate-400">Terminated</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">Full Legal Name *</label>
              <input
                type="text"
                required
                placeholder="e.g. Farooq Qasim"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">Designation / Role *</label>
              <input
                type="text"
                required
                placeholder="e.g. Senior Welding Inspector"
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">Official Email *</label>
              <input
                type="email"
                required
                placeholder="e.g. employee@cemcon.ae"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">Contact Phone</label>
              <input
                type="text"
                placeholder="+971-50-..."
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 focus:ring-1 focus:ring-blue-500 font-mono"
              />
            </div>
          </div>

          {/* COMPENSATION & SALARY SECTION */}
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-blue-500/25 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div className="flex items-center gap-2">
                <Banknote className="h-4 w-4 text-blue-400" />
                <span className="font-bold text-white text-xs uppercase tracking-wider">Compensation & Monthly Salary Setup</span>
              </div>
              <span className="text-[10px] text-blue-400 font-mono">Used for Attendance Payroll</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-slate-300 font-medium mb-1">Salary Structure Type</label>
                <select
                  value={salaryType}
                  onChange={(e) => setSalaryType(e.target.value as any)}
                  className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 focus:ring-1 focus:ring-blue-500"
                >
                  <option value="FIXED">Fixed Monthly Salary</option>
                  <option value="FIXED_PLUS_OT">Fixed Monthly + Overtime</option>
                  <option value="PER_DAY">Per Day Rate</option>
                  <option value="PER_HOUR">Per Hour Rate</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  {salaryType === 'PER_DAY'
                    ? 'Daily Rate (AED)'
                    : salaryType === 'PER_HOUR'
                    ? 'Hourly Rate (AED)'
                    : 'Monthly Base Salary (AED)'}
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="e.g. 3000"
                  value={baseSalary}
                  onChange={(e) => setBaseSalary(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 font-mono focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-slate-300 font-medium mb-1">Overtime Rate (AED / hr)</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="e.g. 25"
                  value={overtimeRate}
                  onChange={(e) => setOvertimeRate(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 font-mono focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-slate-300 font-medium mb-1">Housing Allowance (AED)</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={housingAllowance}
                  onChange={(e) => setHousingAllowance(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-1.5 font-mono focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-slate-300 font-medium mb-1">Transport Allowance (AED)</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={transportAllowance}
                  onChange={(e) => setTransportAllowance(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-1.5 font-mono focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-slate-300 font-medium mb-1">Other Allowances (AED)</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={otherAllowances}
                  onChange={(e) => setOtherAllowances(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-1.5 font-mono focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </div>

            {numericBase > 0 && (
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-slate-400">
                  Total Package: <strong className="text-white">AED {(numericBase + numericAllow).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                </span>
                {isMonthlyType && (
                  <div className="flex items-center gap-3">
                    <span className="text-emerald-400">30-day rate: AED {daily30.toFixed(2)}/day</span>
                    <span className="text-blue-400">31-day rate: AED {daily31.toFixed(2)}/day</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* PASSPORT & TRAVEL DOCUMENT DETAILS SECTION */}
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span className="font-bold text-white text-xs uppercase tracking-wider">Employee Passport Details</span>
              </div>
              <span className="text-[10px] text-emerald-400 font-mono">HR Compliance</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-300 font-medium mb-1">Passport Number</label>
                <input
                  type="text"
                  placeholder="e.g. M12345678"
                  value={passportNo}
                  onChange={(e) => setPassportNo(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 font-mono uppercase focus:ring-1 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-slate-300 font-medium mb-1">Nationality / Country</label>
                <input
                  type="text"
                  placeholder="e.g. United Arab Emirates, Pakistan, India..."
                  value={nationality}
                  onChange={(e) => setNationality(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 focus:ring-1 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-slate-300 font-medium mb-1">Passport Expiry Date</label>
                <input
                  type="date"
                  value={passportExpiry}
                  onChange={(e) => setPassportExpiry(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 font-mono focus:ring-1 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-slate-300 font-medium mb-1">Passport Issue Date</label>
                <input
                  type="date"
                  value={passportIssue}
                  onChange={(e) => setPassportIssue(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 font-mono focus:ring-1 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-slate-300 font-medium mb-1">Place of Issue</label>
                <input
                  type="text"
                  placeholder="e.g. Dubai, Islamabad..."
                  value={passportPlace}
                  onChange={(e) => setPassportPlace(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 focus:ring-1 focus:ring-emerald-500"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">Joining Date *</label>
              <input
                type="date"
                required
                value={joiningDate}
                onChange={(e) => setJoiningDate(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 focus:ring-1 focus:ring-blue-500 font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">Profile Photo URL (Optional)</label>
              <input
                type="url"
                placeholder="https://..."
                value={profilePhoto}
                onChange={(e) => setProfilePhoto(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg px-3 py-2 focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold transition shadow-sm"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{mode === 'edit' ? 'Saving Changes...' : 'Registering...'}</span>
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" />
                  <span>{mode === 'edit' ? 'Save Employee Changes' : 'Register Employee'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
