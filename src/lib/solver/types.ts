import type {
  CalendarExceptionRow,
  CommonHardConstraints,
  StaffingRequirementRow,
} from "../rules/validators";
import type {
  EvalAttendanceType,
  EvalDailyAssignment,
  ScheduleEvaluationResult,
} from "../schedules/evaluator";
import type { PriorityMode, RequestStatus, RequestType } from "../requests/constants";

export type SolverStatus = "optimal" | "feasible" | "infeasible" | "unknown" | "error";

export interface SolverStaffInput {
  id: string;
  staff_code: string;
  full_name: string;
  display_name: string;
  skill_ids: string[];
  workable_weekdays: number[];
  fixed_holidays: number[];
  workable_time_windows: Record<string, { mode: string; start_minute?: number; end_minute?: number }>;
  standard_daily_minutes: number;
  monthly_work_days_min: number | null;
  monthly_work_days_target: number | null;
  monthly_work_days_max: number | null;
  monthly_holidays_min: number | null;
  max_consecutive_work_days: number | null;
  max_daily_minutes: number | null;
  max_weekly_minutes: number | null;
  allowed_attendance_type_ids: string[];
  prev_month_consecutive_days: number;
  active_dates: string[]; // 対象月内で在籍（active/rehired）している日付集合
}

export interface SolverRequestInput {
  id: string;
  staff_id: string;
  staff_name: string;
  target_date: string;
  request_type: RequestType;
  start_minute: number | null;
  end_minute: number | null;
  priority_mode: PriorityMode;
  status: RequestStatus;
}

export interface SolverEventInput {
  id: string;
  title: string;
  target_date: string;
  start_minute: number;
  end_minute: number;
  attendance_type_id: string;
  counts_as_attendance: boolean;
  counts_work_time: boolean;
  counts_onsite: boolean;
  is_fixed: boolean;
  staff_ids: string[];
}

export interface SolverSoftWeights {
  day_off_request_penalty: number;
  work_preference_penalty: number;
  recommended_headcount_shortage_penalty: number;
  monthly_days_deviation_penalty: number;
  weekend_fairness_penalty: number;
  consecutive_work_penalty: number;
  band_fairness_penalty: number;
  workload_concentration_penalty: number;
}

export interface SolverPayload {
  year: number;
  month: number;
  dates: string[];
  slot_interval_minutes: number;
  bands: {
    AM: { start_minute: number; end_minute: number };
    MID: { start_minute: number; end_minute: number };
    PM: { start_minute: number; end_minute: number };
  };
  staff: SolverStaffInput[];
  attendance_types: EvalAttendanceType[];
  staffing_requirements: StaffingRequirementRow[];
  calendar_exceptions: CalendarExceptionRow[];
  common_hard: CommonHardConstraints;
  soft_weights: SolverSoftWeights;
  approved_requests: SolverRequestInput[];
  events: SolverEventInput[];
  locked_assignments: EvalDailyAssignment[];
  time_limit_seconds?: number;
}

export interface InfeasibleDiagnostic {
  date?: string;
  bandOrSlot?: string;
  requiredCount?: number;
  availableCount?: number;
  shortageCount?: number;
  code: string;
  message: string;
  suggestion: string;
}

export interface UnfulfilledRequestItem {
  staffId: string;
  staffName: string;
  date: string;
  requestType: RequestType;
  requestLabel: string;
  assignedSymbol: string;
}

export interface PreflightReport {
  canProceed: boolean;
  blockedReason: string | null;
  unsubmittedStaff: { staffId: string; staffCode: string; fullName: string }[];
  pendingApprovalCount: number;
  fixedEventConflicts: { eventTitle: string; date: string; message: string }[];
  feasibilityIssues: InfeasibleDiagnostic[];
  lockedCellCount: number;
  solverEngineMode: "ortools-cpsat" | "local-cp-exact";
}

export interface SolverResult {
  status: SolverStatus;
  engine: "ortools-cpsat" | "local-cp-exact";
  durationMs: number;
  objectiveScore: number | null;
  assignments: EvalDailyAssignment[];
  infeasibleDiagnostics: InfeasibleDiagnostic[];
  unfulfilledRequests: UnfulfilledRequestItem[];
  evaluation?: ScheduleEvaluationResult;
  errorMessage?: string;
}
