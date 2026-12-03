import { useState } from 'react';
import { Cloud, Download, Settings2 } from 'lucide-react';
import type { AttendanceRecord, Branch, Employee, ShiftConfig } from '../types';
import { buildMonthlyReport, exportDailyAttendanceToCsv, exportMonthlyReportToCsv } from '../services/reportService';

interface ExportPanelProps {
  records: AttendanceRecord[];
  employeesInScope: Employee[];
  branches?: Branch[];
  shifts?: ShiftConfig[];
  selectedDate: string;
  onOpenShiftConfig: () => void;
  onOpenPhotoStorage?: () => void;
}

/** Cụm nút: mở cấu hình ca + lưu trữ ảnh + xuất báo cáo CSV (theo ngày hoặc theo tháng). */
export function ExportPanel({
  records,
  employeesInScope,
  branches,
  shifts,
  selectedDate,
  onOpenShiftConfig,
  onOpenPhotoStorage,
}: ExportPanelProps) {
  const [isExportingMonthly, setIsExportingMonthly] = useState(false);

  const handleExportMonthly = async () => {
    setIsExportingMonthly(true);
    try {
      const [year, month] = selectedDate.split('-').map(Number);
      const report = await buildMonthlyReport(employeesInScope, year, month);
      exportMonthlyReportToCsv(report, year, month, branches);
    } finally {
      setIsExportingMonthly(false);
    }
  };

  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        onClick={onOpenShiftConfig}
        className="flex items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2 text-sm font-medium text-[var(--color-ink)] hover:border-[var(--color-primary)]"
      >
        <Settings2 size={16} />
        Cấu hình ca làm việc
      </button>
      {onOpenPhotoStorage && (
        <button
          type="button"
          onClick={onOpenPhotoStorage}
          className="flex items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2 text-sm font-medium text-[var(--color-ink)] hover:border-[var(--color-primary)]"
        >
          <Cloud size={16} />
          Lưu trữ ảnh (Cloudinary)
        </button>
      )}
      <button
        type="button"
        onClick={() => exportDailyAttendanceToCsv(records, selectedDate, { branches, shifts })}
        className="flex items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2 text-sm font-medium text-[var(--color-ink)] hover:border-[var(--color-primary)]"
      >
        <Download size={16} />
        Xuất chấm công ngày (CSV)
      </button>
      <button
        type="button"
        disabled={isExportingMonthly}
        onClick={handleExportMonthly}
        className="flex items-center gap-1.5 rounded-lg bg-[var(--color-primary)] px-3.5 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
      >
        <Download size={16} />
        Xuất báo cáo tháng (CSV)
      </button>
    </div>
  );
}
