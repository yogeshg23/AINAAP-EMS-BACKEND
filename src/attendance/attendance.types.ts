export interface AttendanceActionInput {
  date?: string;
}

export interface AttendanceResponse {
  date: string;
  clockIn: Date | null;
  clockOut: Date | null;
  breaks: unknown[];
  totalOfficeMinutes: number;
  totalBreakMinutes: number;
  netWorkingMinutes: number;
  lateMinutes: number;
  overtimeMinutes: number;
  status: string;
  monthlyLateCount: number;
}
