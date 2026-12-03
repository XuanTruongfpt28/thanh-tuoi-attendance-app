import { useMemo, useState } from 'react';
import { Search, Camera, X, Edit2, Trash2, Plus, Calculator, Loader2 } from 'lucide-react';
import type {
  AttendanceRecord,
  Branch,
  CheckInStatus,
  CheckOutStatus,
  Employee,
  ShiftConfig,
} from '../types';
import { DEFAULT_BRANCHES } from '../constants/branches';
import { getRecordPhoto } from '../services/attendanceStorage';
import {
  calculateCheckInStatus,
  calculateCheckOutStatus,
  formatMinutesToReadable,
} from '../utils/timeUtils';
import { StatusBadge } from './StatusBadge';

type StatusFilterValue = 'all' | 'on_time' | 'late' | 'early_leave' | 'in_progress';
type EditableCheckOutMode = 'in_progress' | CheckOutStatus;

const STATUS_OPTIONS: { value: StatusFilterValue; label: string }[] = [
  { value: 'all', label: 'Tất cả trạng thái' },
  { value: 'in_progress', label: 'Đang có mặt' },
  { value: 'on_time', label: 'Đúng giờ' },
  { value: 'late', label: 'Đi muộn' },
  { value: 'early_leave', label: 'Về sớm' },
];

interface AttendanceTableProps {
  records: AttendanceRecord[];
  shifts: ShiftConfig[];
  branches?: Branch[];
  employeesInScope?: Employee[];
  selectedDate?: string;
  searchTerm: string;
  onSearchChange: (value: string) => void;
  onNoteChange: (recordId: string, note: string) => void;
  onUpdateRecord?: (recordId: string, updates: Partial<AttendanceRecord>) => Promise<unknown>;
  onDeleteRecord?: (recordId: string) => Promise<unknown>;
  onAddManualRecord?: (params: {
    employeeId: string;
    employeeName: string;
    branchId: string;
    shift: ShiftConfig;
    date: string;
    checkInTime?: string;
    checkOutTime?: string;
    checkInStatus?: CheckInStatus;
    lateMinutes?: number;
    checkOutStatus?: CheckOutStatus;
    earlyLeaveMinutes?: number;
    overtimeMinutes?: number;
    note?: string;
  }) => Promise<unknown>;
}

/** Chuẩn hoá "7:10" thành "07:10" để input type="time" hiển thị đúng. */
function normalizeTimeInput(time?: string): string {
  if (!time) return '';
  const parts = time.trim().split(':');
  if (parts.length !== 2) return '';
  const hour = Number(parts[0]);
  const minute = Number(parts[1]);
  if (Number.isNaN(hour) || Number.isNaN(minute)) return '';
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** Bảng chấm công realtime: tìm kiếm theo tên/mã NV, lọc trạng thái, ghi chú lý do, chỉnh sửa trạng thái (Admin). */
export function AttendanceTable({
  records,
  shifts,
  branches = DEFAULT_BRANCHES,
  employeesInScope = [],
  selectedDate,
  searchTerm,
  onSearchChange,
  onNoteChange,
  onUpdateRecord,
  onDeleteRecord,
  onAddManualRecord,
}: AttendanceTableProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilterValue>('all');
  const [photoCache, setPhotoCache] = useState<Record<string, string | null>>({});
  const [previewPhoto, setPreviewPhoto] = useState<{
    title: string;
    url: string | null;
    isLoading: boolean;
    error?: string;
  } | null>(null);
  const [editingRecord, setEditingRecord] = useState<AttendanceRecord | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);

  const openPhotoPreview = async (record: AttendanceRecord, type: 'check_in' | 'check_out') => {
    const timeLabel = type === 'check_in' ? record.checkInTime : record.checkOutTime;
    const title = `${type === 'check_in' ? 'Ảnh Check-in' : 'Ảnh Check-out'}: ${record.employeeName} (${timeLabel || ''})`;
    const directPhoto = type === 'check_in' ? record.checkInPhoto : record.checkOutPhoto;
    const cacheKey = `${record.id}:${type}`;

    if (directPhoto) {
      setPreviewPhoto({ title, url: directPhoto, isLoading: false });
      return;
    }

    if (cacheKey in photoCache) {
      setPreviewPhoto({ title, url: photoCache[cacheKey], isLoading: false });
      return;
    }

    setPreviewPhoto({ title, url: null, isLoading: true });
    try {
      const fetched = await getRecordPhoto(record.id, type);
      setPhotoCache((prev) => ({ ...prev, [cacheKey]: fetched }));
      setPreviewPhoto({ title, url: fetched, isLoading: false });
    } catch {
      setPreviewPhoto({
        title,
        url: null,
        isLoading: false,
        error: 'Không thể tải ảnh. Vui lòng thử lại.',
      });
    }
  };

  const branchNameById = useMemo(
    () => new Map(branches.map((b) => [b.id, b.name])),
    [branches],
  );
  const shiftNameById = useMemo(() => new Map(shifts.map((s) => [s.id, s.name])), [shifts]);

  const visibleRecords = useMemo(() => {
    if (statusFilter === 'all') return records;
    return records.filter((record) => {
      if (statusFilter === 'in_progress') return !record.checkOutTime;
      if (statusFilter === 'late') return record.checkInStatus === 'late';
      if (statusFilter === 'early_leave') return record.checkOutStatus === 'early_leave';
      if (statusFilter === 'on_time') return record.checkInStatus === 'on_time';
      return true;
    });
  }, [records, statusFilter]);

  return (
    <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]">
      <div className="flex flex-col gap-3 border-b border-[var(--color-border)] p-4 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex flex-1 items-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 sm:max-w-xs">
          <Search size={16} className="text-[var(--color-ink-soft)]" />
          <input
            value={searchTerm}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Tìm theo tên hoặc mã NV..."
            className="w-full bg-transparent text-sm outline-none placeholder:text-[var(--color-ink-soft)]"
          />
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilterValue)}
            className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-ink)] outline-none"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {onAddManualRecord && employeesInScope.length > 0 && shifts.length > 0 && (
            <button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-primary)] bg-[var(--color-primary)]/10 px-3 py-2 text-sm font-medium text-[var(--color-primary-dark)] hover:bg-[var(--color-primary)]/20 cursor-pointer"
            >
              <Plus size={15} />
              <span>Chấm công bù</span>
            </button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-[var(--color-border)] text-xs uppercase tracking-wide text-[var(--color-ink-soft)]">
              <th className="px-4 py-3 font-medium normal-case">Nhân viên</th>
              <th className="px-4 py-3 font-medium normal-case">Chi nhánh</th>
              <th className="px-4 py-3 font-medium normal-case">Ca</th>
              <th className="px-4 py-3 font-medium normal-case">Vào ca</th>
              <th className="px-4 py-3 font-medium normal-case">Tan ca</th>
              <th className="px-4 py-3 font-medium normal-case">Ghi chú</th>
              {onUpdateRecord && (
                <th className="px-4 py-3 font-medium normal-case text-right">Thao tác</th>
              )}
            </tr>
          </thead>
          <tbody>
            {visibleRecords.length === 0 && (
              <tr>
                <td
                  colSpan={onUpdateRecord ? 7 : 6}
                  className="px-4 py-8 text-center text-sm text-[var(--color-ink-soft)]"
                >
                  Không có dữ liệu điểm danh phù hợp.
                </td>
              </tr>
            )}
            {visibleRecords.map((record) => (
              <tr key={record.id} className="border-b border-[var(--color-border)] last:border-0">
                <td className="px-4 py-3">
                  <p className="font-medium text-[var(--color-ink)]">{record.employeeName}</p>
                  <p className="text-xs text-[var(--color-ink-soft)]">{record.employeeId}</p>
                </td>
                <td className="px-4 py-3 text-[var(--color-ink-soft)]">
                  {branchNameById.get(record.branchId) ?? record.branchId}
                </td>
                <td className="px-4 py-3 text-[var(--color-ink-soft)]">
                  {shiftNameById.get(record.shiftId) ?? record.shiftId}
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1.5">
                    <p className="text-[var(--color-ink)]">{record.checkInTime ?? '—'}</p>
                    {(record.checkInPhoto || record.checkInTime) && (
                      <button
                        type="button"
                        onClick={() => openPhotoPreview(record, 'check_in')}
                        className="inline-flex items-center gap-0.5 rounded-md bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                        title="Bấm xem ảnh check-in"
                      >
                        <Camera size={11} />
                        <span>Ảnh</span>
                      </button>
                    )}
                  </div>
                  {record.checkInStatus === 'late' && (
                    <StatusBadge tone="amber">
                      Trễ {formatMinutesToReadable(record.lateMinutes ?? 0)}
                    </StatusBadge>
                  )}
                  {record.checkInStatus === 'on_time' && <StatusBadge tone="primary">Đúng giờ</StatusBadge>}
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1.5">
                    <p className="text-[var(--color-ink)]">{record.checkOutTime ?? '—'}</p>
                    {(record.checkOutPhoto || record.checkOutTime) && (
                      <button
                        type="button"
                        onClick={() => openPhotoPreview(record, 'check_out')}
                        className="inline-flex items-center gap-0.5 rounded-md bg-blue-50 border border-blue-200 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 hover:bg-blue-100 cursor-pointer"
                        title="Bấm xem ảnh check-out"
                      >
                        <Camera size={11} />
                        <span>Ảnh</span>
                      </button>
                    )}
                  </div>
                  {record.checkOutStatus === 'early_leave' && (
                    <StatusBadge tone="red">
                      Về sớm {formatMinutesToReadable(record.earlyLeaveMinutes ?? 0)}
                    </StatusBadge>
                  )}
                  {record.checkOutStatus === 'overtime' && (
                    <StatusBadge tone="blue">
                      Tăng ca {formatMinutesToReadable(record.overtimeMinutes ?? 0)}
                    </StatusBadge>
                  )}
                  {record.checkOutStatus === 'on_time' && <StatusBadge tone="primary">Đúng giờ</StatusBadge>}
                  {!record.checkOutTime && <StatusBadge tone="neutral">Đang có mặt</StatusBadge>}
                </td>
                <td className="px-4 py-3">
                  <input
                    key={`${record.id}-${record.note ?? ''}`}
                    defaultValue={record.note ?? ''}
                    onBlur={(e) => {
                      if (e.target.value !== (record.note ?? '')) {
                        onNoteChange(record.id, e.target.value);
                      }
                    }}
                    placeholder="Thêm ghi chú..."
                    className="w-40 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm outline-none hover:border-[var(--color-border)] focus:border-[var(--color-primary)] focus:bg-[var(--color-bg)]"
                  />
                </td>
                {onUpdateRecord && (
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setEditingRecord(record)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-ink)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary-dark)] cursor-pointer"
                      title="Chỉnh sửa thông tin và trạng thái chấm công"
                    >
                      <Edit2 size={13} />
                      <span>Sửa</span>
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* MODAL XEM ẢNH ĐIỂM DANH */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[var(--color-border)]">
              <h3 className="font-display text-sm font-bold text-[var(--color-ink)]">
                {previewPhoto.title}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="rounded-lg p-1.5 text-[var(--color-ink-soft)] hover:bg-[var(--color-bg)] cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="mt-4 overflow-hidden rounded-2xl border border-[var(--color-border)] bg-zinc-900 flex items-center justify-center h-80">
              {previewPhoto.isLoading ? (
                <div className="flex flex-col items-center gap-2 text-xs text-zinc-300">
                  <Loader2 size={24} className="animate-spin" />
                  <span>Đang tải ảnh...</span>
                </div>
              ) : previewPhoto.url ? (
                <img
                  src={previewPhoto.url}
                  alt="Ảnh điểm danh"
                  className="h-full w-full object-cover"
                />
              ) : (
                <p className="px-6 text-center text-xs text-zinc-300">
                  {previewPhoto.error ||
                    'Lượt chấm công này không có ảnh lưu trữ (chấm công bù hoặc ảnh cũ đã được dọn dẹp).'}
                </p>
              )}
            </div>

            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="rounded-xl bg-zinc-800 px-5 py-2 text-xs font-semibold text-white hover:bg-black cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CHỈNH SỬA TRẠNG THÁI CHẤM CÔNG (ADMIN) */}
      {editingRecord && onUpdateRecord && (
        <EditAttendanceModal
          record={editingRecord}
          branches={branches}
          shifts={shifts}
          onClose={() => setEditingRecord(null)}
          onSubmit={async (updates) => {
            await onUpdateRecord(editingRecord.id, updates);
            setPhotoCache((prev) => {
              const next = { ...prev };
              delete next[`${editingRecord.id}:check_in`];
              delete next[`${editingRecord.id}:check_out`];
              return next;
            });
            setEditingRecord(null);
          }}
          onDelete={
            onDeleteRecord
              ? async () => {
                  await onDeleteRecord(editingRecord.id);
                  setEditingRecord(null);
                }
              : undefined
          }
        />
      )}

      {/* MODAL CHẤM CÔNG BÙ (THÊM MỚI THỦ CÔNG) */}
      {isAddModalOpen && onAddManualRecord && selectedDate && (
        <AddManualAttendanceModal
          selectedDate={selectedDate}
          employees={employeesInScope}
          existingRecords={records}
          branches={branches}
          shifts={shifts}
          onClose={() => setIsAddModalOpen(false)}
          onSubmit={async (params) => {
            await onAddManualRecord(params);
            setIsAddModalOpen(false);
          }}
        />
      )}
    </div>
  );
}

// ================= MODAL CHỈNH SỬA BẢN GHI CHẤM CÔNG =================

function EditAttendanceModal({
  record,
  branches,
  shifts,
  onClose,
  onSubmit,
  onDelete,
}: {
  record: AttendanceRecord;
  branches: Branch[];
  shifts: ShiftConfig[];
  onClose: () => void;
  onSubmit: (updates: Partial<AttendanceRecord>) => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const [branchId, setBranchId] = useState(record.branchId);
  const [shiftId, setShiftId] = useState(record.shiftId);
  const [checkInTime, setCheckInTime] = useState(normalizeTimeInput(record.checkInTime));
  const [checkInStatus, setCheckInStatus] = useState<CheckInStatus>(record.checkInStatus || 'on_time');
  const [lateMinutes, setLateMinutes] = useState<number>(record.lateMinutes ?? 0);

  const [checkOutMode, setCheckOutMode] = useState<EditableCheckOutMode>(
    record.checkOutTime ? (record.checkOutStatus || 'on_time') : 'in_progress',
  );
  const [checkOutTime, setCheckOutTime] = useState(normalizeTimeInput(record.checkOutTime));
  const [earlyLeaveMinutes, setEarlyLeaveMinutes] = useState<number>(record.earlyLeaveMinutes ?? 0);
  const [overtimeMinutes, setOvertimeMinutes] = useState<number>(record.overtimeMinutes ?? 0);

  const [note, setNote] = useState(record.note ?? '');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const selectedShift = useMemo(
    () => shifts.find((s) => s.id === shiftId) ?? shifts[0],
    [shifts, shiftId],
  );

  const recalculateCheckIn = (timeVal: string, targetShift = selectedShift) => {
    if (!targetShift || !timeVal) return;
    try {
      const res = calculateCheckInStatus(targetShift, timeVal);
      setCheckInStatus(res.status);
      setLateMinutes(res.lateMinutes);
    } catch {}
  };

  const recalculateCheckOut = (timeVal: string, targetShift = selectedShift) => {
    if (!targetShift || !timeVal) return;
    try {
      const res = calculateCheckOutStatus(targetShift, timeVal);
      setCheckOutMode(res.status);
      setEarlyLeaveMinutes(res.earlyLeaveMinutes);
      setOvertimeMinutes(res.overtimeMinutes);
    } catch {}
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);

    if (!checkInTime) {
      setErr('Vui lòng nhập giờ vào ca.');
      return;
    }
    if (checkOutMode !== 'in_progress' && !checkOutTime) {
      setErr('Vui lòng nhập giờ tan ca hoặc chọn trạng thái "Đang có mặt (chưa tan ca)".');
      return;
    }

    setIsSubmitting(true);
    try {
      const updates: Partial<AttendanceRecord> = {
        branchId,
        shiftId,
        checkInTime,
        checkInStatus,
        lateMinutes: checkInStatus === 'late' ? Math.max(0, Number(lateMinutes) || 0) : 0,
        note: note.trim() || undefined,
      };

      if (checkOutMode === 'in_progress') {
        updates.checkOutTime = undefined;
        updates.checkOutStatus = undefined;
        updates.checkOutPhoto = undefined;
        updates.earlyLeaveMinutes = 0;
        updates.overtimeMinutes = 0;
      } else {
        updates.checkOutTime = checkOutTime;
        updates.checkOutStatus = checkOutMode;
        updates.earlyLeaveMinutes =
          checkOutMode === 'early_leave' ? Math.max(0, Number(earlyLeaveMinutes) || 0) : 0;
        updates.overtimeMinutes =
          checkOutMode === 'overtime' ? Math.max(0, Number(overtimeMinutes) || 0) : 0;
      }

      await onSubmit(updates);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Lưu thay đổi thất bại.');
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!onDelete) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setIsSubmitting(true);
    setErr(null);
    try {
      await onDelete();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Xoá bản ghi thất bại.');
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-2xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--color-border)]">
          <div>
            <h3 className="font-display text-base font-bold text-[var(--color-ink)]">
              Chỉnh sửa trạng thái chấm công
            </h3>
            <p className="text-xs text-[var(--color-ink-soft)]">
              {record.employeeName} ({record.employeeId}) · Ngày {record.date}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--color-ink-soft)] hover:bg-[var(--color-bg)] cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {err && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {err}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--color-ink)]">
                Chi nhánh
              </label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
                {!branches.some((b) => b.id === branchId) && (
                  <option value={branchId}>{branchId}</option>
                )}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--color-ink)]">
                Ca làm việc
              </label>
              <select
                value={shiftId}
                onChange={(e) => setShiftId(e.target.value)}
                className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
              >
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.startTime} - {s.endTime})
                  </option>
                ))}
                {!shifts.some((s) => s.id === shiftId) && (
                  <option value={shiftId}>{shiftId}</option>
                )}
              </select>
            </div>
          </div>

          {/* KHỐI VÀO CA */}
          <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)]/60 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[var(--color-ink)]">Thông tin Vào ca</span>
              {selectedShift && checkInTime && (
                <button
                  type="button"
                  onClick={() => recalculateCheckIn(checkInTime)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--color-primary-dark)] hover:underline cursor-pointer"
                >
                  <Calculator size={12} />
                  <span>Tính lại theo ca</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--color-ink-soft)]">
                  Giờ vào
                </label>
                <input
                  type="time"
                  value={checkInTime}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCheckInTime(val);
                    recalculateCheckIn(val);
                  }}
                  className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--color-ink-soft)]">
                  Trạng thái vào
                </label>
                <select
                  value={checkInStatus}
                  onChange={(e) => {
                    const nextStatus = e.target.value as CheckInStatus;
                    setCheckInStatus(nextStatus);
                    if (nextStatus === 'on_time') {
                      setLateMinutes(0);
                    }
                  }}
                  className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
                >
                  <option value="on_time">Đúng giờ</option>
                  <option value="late">Đi muộn</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--color-ink-soft)]">
                  Số phút trễ
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={checkInStatus !== 'late'}
                  value={checkInStatus === 'late' ? lateMinutes : 0}
                  onChange={(e) => setLateMinutes(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)] disabled:opacity-50"
                />
              </div>
            </div>
          </div>

          {/* KHỐI TAN CA */}
          <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)]/60 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[var(--color-ink)]">Thông tin Tan ca</span>
              {selectedShift && checkOutMode !== 'in_progress' && checkOutTime && (
                <button
                  type="button"
                  onClick={() => recalculateCheckOut(checkOutTime)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--color-primary-dark)] hover:underline cursor-pointer"
                >
                  <Calculator size={12} />
                  <span>Tính lại theo ca</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--color-ink-soft)]">
                  Trạng thái tan ca
                </label>
                <select
                  value={checkOutMode}
                  onChange={(e) => {
                    const nextMode = e.target.value as EditableCheckOutMode;
                    setCheckOutMode(nextMode);
                    if (nextMode === 'in_progress') {
                      setCheckOutTime('');
                      setEarlyLeaveMinutes(0);
                      setOvertimeMinutes(0);
                    } else if (!checkOutTime && selectedShift) {
                      setCheckOutTime(normalizeTimeInput(selectedShift.endTime));
                    }
                    if (nextMode === 'on_time') {
                      setEarlyLeaveMinutes(0);
                      setOvertimeMinutes(0);
                    } else if (nextMode === 'early_leave') {
                      setOvertimeMinutes(0);
                    } else if (nextMode === 'overtime') {
                      setEarlyLeaveMinutes(0);
                    }
                  }}
                  className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
                >
                  <option value="in_progress">Đang có mặt (chưa tan ca)</option>
                  <option value="on_time">Đúng giờ</option>
                  <option value="early_leave">Về sớm</option>
                  <option value="overtime">Tăng ca</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--color-ink-soft)]">
                  Giờ ra
                </label>
                <input
                  type="time"
                  disabled={checkOutMode === 'in_progress'}
                  value={checkOutTime}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCheckOutTime(val);
                    if (val) recalculateCheckOut(val);
                  }}
                  className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)] disabled:opacity-50"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--color-ink-soft)]">
                  {checkOutMode === 'early_leave'
                    ? 'Số phút về sớm'
                    : checkOutMode === 'overtime'
                      ? 'Số phút tăng ca'
                      : 'Số phút chênh lệch'}
                </label>
                {checkOutMode === 'early_leave' ? (
                  <input
                    type="number"
                    min={0}
                    value={earlyLeaveMinutes}
                    onChange={(e) => setEarlyLeaveMinutes(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
                  />
                ) : checkOutMode === 'overtime' ? (
                  <input
                    type="number"
                    min={0}
                    value={overtimeMinutes}
                    onChange={(e) => setOvertimeMinutes(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
                  />
                ) : (
                  <input
                    type="number"
                    disabled
                    value={0}
                    className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] opacity-50"
                  />
                )}
              </div>
            </div>
          </div>

          {/* GHI CHÚ */}
          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--color-ink)]">
              Ghi chú
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="VD: Admin duyệt đúng giờ, quên bấm tan ca..."
              className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--color-border)]">
            {onDelete ? (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleDelete}
                className={`inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  confirmDelete
                    ? 'bg-red-600 text-white hover:bg-red-700'
                    : 'border border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                }`}
              >
                <Trash2 size={13} />
                <span>{confirmDelete ? 'Bấm lại để xác nhận xoá' : 'Xoá bản ghi'}</span>
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-[var(--color-border)] px-4 py-2 text-xs font-medium text-[var(--color-ink-soft)] hover:bg-[var(--color-bg)] cursor-pointer"
              >
                Huỷ
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="rounded-xl bg-[var(--color-primary)] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[var(--color-primary-dark)] disabled:opacity-50 cursor-pointer"
              >
                {isSubmitting ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

// ================= MODAL CHẤM CÔNG BÙ (THỦ CÔNG) =================

function AddManualAttendanceModal({
  selectedDate,
  employees,
  existingRecords,
  branches,
  shifts,
  onClose,
  onSubmit,
}: {
  selectedDate: string;
  employees: Employee[];
  existingRecords: AttendanceRecord[];
  branches: Branch[];
  shifts: ShiftConfig[];
  onClose: () => void;
  onSubmit: (params: {
    employeeId: string;
    employeeName: string;
    branchId: string;
    shift: ShiftConfig;
    date: string;
    checkInTime?: string;
    checkOutTime?: string;
    checkInStatus?: CheckInStatus;
    lateMinutes?: number;
    checkOutStatus?: CheckOutStatus;
    earlyLeaveMinutes?: number;
    overtimeMinutes?: number;
    note?: string;
  }) => Promise<void>;
}) {
  const checkedInIds = useMemo(
    () => new Set(existingRecords.map((r) => r.employeeId.toLowerCase())),
    [existingRecords],
  );
  const initialEmp =
    employees.find((e) => !checkedInIds.has(e.id.toLowerCase())) || employees[0];

  const [employeeKey, setEmployeeKey] = useState(initialEmp?.id || '');
  const [branchId, setBranchId] = useState(initialEmp?.branchId || branches[0]?.id || '');
  const [shiftId, setShiftId] = useState(shifts[0]?.id || '');
  const initialShift = shifts[0];

  const [checkInTime, setCheckInTime] = useState(
    normalizeTimeInput(initialShift?.startTime || '07:30'),
  );
  const [checkInStatus, setCheckInStatus] = useState<CheckInStatus>('on_time');
  const [lateMinutes, setLateMinutes] = useState<number>(0);

  const [checkOutMode, setCheckOutMode] = useState<EditableCheckOutMode>('on_time');
  const [checkOutTime, setCheckOutTime] = useState(
    normalizeTimeInput(initialShift?.endTime || '17:30'),
  );
  const [earlyLeaveMinutes, setEarlyLeaveMinutes] = useState<number>(0);
  const [overtimeMinutes, setOvertimeMinutes] = useState<number>(0);
  const [note, setNote] = useState('Admin chấm công bù');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const selectedShift = useMemo(
    () => shifts.find((s) => s.id === shiftId) ?? shifts[0],
    [shifts, shiftId],
  );

  const handleEmployeeChange = (id: string) => {
    setEmployeeKey(id);
    const emp = employees.find((e) => e.id === id);
    if (emp?.branchId) setBranchId(emp.branchId);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);

    const emp = employees.find((item) => item.id === employeeKey);
    if (!emp || !selectedShift) {
      setErr('Vui lòng chọn nhân viên và ca làm việc.');
      return;
    }
    if (!checkInTime) {
      setErr('Vui lòng nhập giờ vào.');
      return;
    }
    if (checkOutMode !== 'in_progress' && !checkOutTime) {
      setErr('Vui lòng nhập giờ ra hoặc chọn "Đang có mặt (chưa tan ca)".');
      return;
    }

    setIsSubmitting(true);
    try {
      await onSubmit({
        employeeId: emp.id,
        employeeName: emp.name,
        branchId,
        shift: selectedShift,
        date: selectedDate,
        checkInTime,
        checkInStatus,
        lateMinutes: checkInStatus === 'late' ? Math.max(0, Number(lateMinutes) || 0) : 0,
        checkOutTime: checkOutMode === 'in_progress' ? undefined : checkOutTime,
        checkOutStatus: checkOutMode === 'in_progress' ? undefined : checkOutMode,
        earlyLeaveMinutes:
          checkOutMode === 'early_leave' ? Math.max(0, Number(earlyLeaveMinutes) || 0) : 0,
        overtimeMinutes:
          checkOutMode === 'overtime' ? Math.max(0, Number(overtimeMinutes) || 0) : 0,
        note: note.trim() || undefined,
      });
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Không thể tạo bản ghi chấm công.');
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-2xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--color-border)]">
          <div>
            <h3 className="font-display text-base font-bold text-[var(--color-ink)]">
              Chấm công bù cho nhân viên
            </h3>
            <p className="text-xs text-[var(--color-ink-soft)]">
              Ngày áp dụng: {selectedDate}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--color-ink-soft)] hover:bg-[var(--color-bg)] cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {err && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {err}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--color-ink)]">
              Nhân viên
            </label>
            <select
              value={employeeKey}
              onChange={(e) => handleEmployeeChange(e.target.value)}
              className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
            >
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} ({emp.id}) {checkedInIds.has(emp.id.toLowerCase()) ? '· Đã có chấm công' : '· Chưa chấm công'}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--color-ink)]">
                Chi nhánh
              </label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--color-ink)]">
                Ca làm việc
              </label>
              <select
                value={shiftId}
                onChange={(e) => setShiftId(e.target.value)}
                className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
              >
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.startTime} - {s.endTime})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)]/60 p-3.5 space-y-3">
            <span className="block text-xs font-bold text-[var(--color-ink)]">Vào ca</span>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--color-ink-soft)]">
                  Giờ vào
                </label>
                <input
                  type="time"
                  value={checkInTime}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCheckInTime(val);
                    if (selectedShift && val) {
                      try {
                        const res = calculateCheckInStatus(selectedShift, val);
                        setCheckInStatus(res.status);
                        setLateMinutes(res.lateMinutes);
                      } catch {}
                    }
                  }}
                  className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--color-ink-soft)]">
                  Trạng thái vào
                </label>
                <select
                  value={checkInStatus}
                  onChange={(e) => {
                    const nextStatus = e.target.value as CheckInStatus;
                    setCheckInStatus(nextStatus);
                    if (nextStatus === 'on_time') setLateMinutes(0);
                  }}
                  className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
                >
                  <option value="on_time">Đúng giờ</option>
                  <option value="late">Đi muộn</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--color-ink-soft)]">
                  Số phút trễ
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={checkInStatus !== 'late'}
                  value={checkInStatus === 'late' ? lateMinutes : 0}
                  onChange={(e) => setLateMinutes(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)] disabled:opacity-50"
                />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)]/60 p-3.5 space-y-3">
            <span className="block text-xs font-bold text-[var(--color-ink)]">Tan ca</span>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--color-ink-soft)]">
                  Trạng thái tan ca
                </label>
                <select
                  value={checkOutMode}
                  onChange={(e) => {
                    const nextMode = e.target.value as EditableCheckOutMode;
                    setCheckOutMode(nextMode);
                    if (nextMode === 'in_progress') {
                      setCheckOutTime('');
                      setEarlyLeaveMinutes(0);
                      setOvertimeMinutes(0);
                    } else if (!checkOutTime && selectedShift) {
                      setCheckOutTime(normalizeTimeInput(selectedShift.endTime));
                    }
                  }}
                  className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
                >
                  <option value="in_progress">Đang có mặt (chưa tan ca)</option>
                  <option value="on_time">Đúng giờ</option>
                  <option value="early_leave">Về sớm</option>
                  <option value="overtime">Tăng ca</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--color-ink-soft)]">
                  Giờ ra
                </label>
                <input
                  type="time"
                  disabled={checkOutMode === 'in_progress'}
                  value={checkOutTime}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCheckOutTime(val);
                    if (selectedShift && val) {
                      try {
                        const res = calculateCheckOutStatus(selectedShift, val);
                        setCheckOutMode(res.status);
                        setEarlyLeaveMinutes(res.earlyLeaveMinutes);
                        setOvertimeMinutes(res.overtimeMinutes);
                      } catch {}
                    }
                  }}
                  className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)] disabled:opacity-50"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--color-ink-soft)]">
                  {checkOutMode === 'early_leave'
                    ? 'Số phút về sớm'
                    : checkOutMode === 'overtime'
                      ? 'Số phút tăng ca'
                      : 'Số phút chênh lệch'}
                </label>
                {checkOutMode === 'early_leave' ? (
                  <input
                    type="number"
                    min={0}
                    value={earlyLeaveMinutes}
                    onChange={(e) => setEarlyLeaveMinutes(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
                  />
                ) : checkOutMode === 'overtime' ? (
                  <input
                    type="number"
                    min={0}
                    value={overtimeMinutes}
                    onChange={(e) => setOvertimeMinutes(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
                  />
                ) : (
                  <input
                    type="number"
                    disabled
                    value={0}
                    className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-ink)] opacity-50"
                  />
                )}
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--color-ink)]">
              Ghi chú
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[var(--color-border)]">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--color-border)] px-4 py-2 text-xs font-medium text-[var(--color-ink-soft)] hover:bg-[var(--color-bg)] cursor-pointer"
            >
              Huỷ
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-xl bg-[var(--color-primary)] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[var(--color-primary-dark)] disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? 'Đang lưu...' : 'Lưu chấm công'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
