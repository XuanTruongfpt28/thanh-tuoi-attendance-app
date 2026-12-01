/**
 * ============================================================
 *  attendanceStorage.ts - Logic lưu trữ & nghiệp vụ chấm công
 * ============================================================
 * File này chịu trách nhiệm duy nhất: đọc/ghi AttendanceRecord và áp
 * dụng nghiệp vụ check-in/check-out. Component KHÔNG được tự tính
 * toán trạng thái điểm danh - mọi thứ đi qua các hàm ở đây.
 */
import type { AttendanceRecord, ShiftConfig } from '../types';
import { STORAGE_KEYS, type IStorageAdapter } from './storage/StorageAdapter';
import { createAdapter } from './storage/adapterFactory';
import { supabase } from './supabaseClient';
import { DEFAULT_BRANCHES } from '../constants/branches';
import {
  calculateCheckInStatus,
  calculateCheckOutStatus,
  getCurrentDateString,
  getCurrentTimeString,
} from '../utils/timeUtils';

const storageMode = import.meta.env.VITE_STORAGE_MODE || 'local';

/** Đồng bộ branch, employee, shift_config lên Supabase trước khi check-in để tránh FK error */
async function ensureSupabaseRefsExist(params: {
  employeeId: string;
  employeeName: string;
  branchId: string;
  shift: ShiftConfig;
}): Promise<void> {
  if (storageMode !== 'supabase') return;

  // 1. Upsert branch
  const foundBranch = DEFAULT_BRANCHES.find((b) => b.id === params.branchId);
  const { error: bErr } = await supabase.from('branches').upsert({
    id: params.branchId,
    name: foundBranch?.name || params.branchId,
    address: foundBranch?.address || null,
  });
  if (bErr) console.warn('Không thể đồng bộ branches trước check-in:', bErr.message);

  // 2. Upsert employee
  const { error: eErr } = await supabase.from('employees').upsert({
    id: params.employeeId,
    name: params.employeeName,
    branch_id: params.branchId,
    position: null,
  });
  if (eErr) console.warn('Không thể đồng bộ employees trước check-in:', eErr.message);

  // 3. Upsert shift_config
  const { error: sErr } = await supabase.from('shift_configs').upsert({
    id: params.shift.id,
    name: params.shift.name,
    start_time: params.shift.startTime,
    end_time: params.shift.endTime,
    grace_period_minutes: params.shift.gracePeriodMinutes ?? 0,
  });
  if (sErr) console.warn('Không thể đồng bộ shift_configs trước check-in:', sErr.message);
}

const adapter: IStorageAdapter<AttendanceRecord> = createAdapter<AttendanceRecord>(
  STORAGE_KEYS.ATTENDANCE_RECORDS,
  'attendance_records',
);

/** Lấy toàn bộ bản ghi chấm công (không lọc). */
export async function getAllAttendanceRecords(): Promise<AttendanceRecord[]> {
  return adapter.getAll();
}

/** Lấy danh sách bản ghi chấm công theo ngày, và (tuỳ chọn) theo chi nhánh. */
export async function getAttendanceRecords(params: {
  date: string;
  branchId?: string;
}): Promise<AttendanceRecord[]> {
  const all = await adapter.getAll();
  return all.filter((record) => {
    const matchDate = record.date === params.date;
    const matchBranch = !params.branchId || params.branchId === 'ALL' || record.branchId === params.branchId;
    return matchDate && matchBranch;
  });
}

/**
 * Tìm bản ghi chấm công hiện tại (chưa check-out) của một nhân viên
 * trong ngày, dùng để xác định nhân viên đang bấm Check-in hay Check-out.
 */
export async function findOpenRecordForEmployee(
  employeeId: string,
  date: string,
): Promise<AttendanceRecord | undefined> {
  const all = await adapter.getAll();
  return all.find(
    (record) => record.employeeId === employeeId && record.date === date && !record.checkOutTime,
  );
}

/**
 * Thực hiện CHECK-IN cho một nhân viên: tạo bản ghi mới, tính trạng thái
 * (Đúng giờ / Đi muộn kèm số phút) dựa trên ca được chọn, rồi lưu lại.
 */
export async function checkIn(params: {
  employeeId: string;
  employeeName: string;
  branchId: string;
  shift: ShiftConfig;
  checkInPhoto?: string;
}): Promise<AttendanceRecord> {
  // Đồng bộ branch, employee, shift lên Supabase trước để tránh FK constraint error
  await ensureSupabaseRefsExist({
    employeeId: params.employeeId,
    employeeName: params.employeeName,
    branchId: params.branchId,
    shift: params.shift,
  });

  const date = getCurrentDateString();
  const checkInTime = getCurrentTimeString();
  const { status, lateMinutes } = calculateCheckInStatus(params.shift, checkInTime);

  const newRecord: AttendanceRecord = {
    id: `att_${Date.now()}`,
    employeeId: params.employeeId,
    employeeName: params.employeeName,
    branchId: params.branchId,
    shiftId: params.shift.id,
    date,
    checkInTime,
    checkInStatus: status,
    lateMinutes,
    checkInPhoto: params.checkInPhoto,
  };

  const all = await adapter.getAll();
  await adapter.saveAll([...all, newRecord]);
  return newRecord;
}

/**
 * Thực hiện CHECK-OUT cho một bản ghi đã tồn tại: tính trạng thái
 * (Đúng giờ / Về sớm / Tăng ca) dựa trên ca đã áp dụng lúc check-in.
 */
export async function checkOut(params: {
  recordId: string;
  shift: ShiftConfig;
  checkOutPhoto?: string;
}): Promise<AttendanceRecord> {
  const checkOutTime = getCurrentTimeString();
  const { status, earlyLeaveMinutes, overtimeMinutes } = calculateCheckOutStatus(
    params.shift,
    checkOutTime,
  );

  const all = await adapter.getAll();
  let updatedRecord: AttendanceRecord | undefined;

  const updatedList = all.map((record) => {
    if (record.id !== params.recordId) return record;
    updatedRecord = {
      ...record,
      checkOutTime,
      checkOutStatus: status,
      earlyLeaveMinutes,
      overtimeMinutes,
      checkOutPhoto: params.checkOutPhoto,
    };
    return updatedRecord;
  });

  if (!updatedRecord) {
    throw new Error(`Không tìm thấy bản ghi chấm công với id "${params.recordId}" để check-out.`);
  }

  await adapter.saveAll(updatedList);
  return updatedRecord;
}

/** Cập nhật ghi chú lý do cho một bản ghi chấm công (đi trễ có phép, nghỉ ốm...). */
export async function updateRecordNote(recordId: string, note: string): Promise<void> {
  if (storageMode === 'supabase') {
    const { error } = await supabase
      .from('attendance_records')
      .update({ note: note || null })
      .eq('id', recordId);
    if (error) {
      console.error('Lỗi cập nhật ghi chú chấm công:', error.message);
      throw new Error(error.message);
    }
    return;
  }

  const all = await adapter.getAll();
  const updated = all.map((record) => (record.id === recordId ? { ...record, note } : record));
  await adapter.saveAll(updated);
}

/**
 * Cập nhật thông tin & trạng thái bản ghi chấm công (dành cho Admin chỉnh sửa).
 * Hỗ trợ chỉnh chi nhánh, ca làm việc, giờ vào/ra, trạng thái vào/ra, số phút và ghi chú.
 */
export async function updateAttendanceRecord(
  recordId: string,
  updates: Partial<AttendanceRecord>,
): Promise<AttendanceRecord> {
  if (storageMode === 'supabase') {
    // Đảm bảo branch & shift tồn tại trong Supabase nếu có thay đổi
    if (updates.branchId) {
      const foundBranch = DEFAULT_BRANCHES.find((b) => b.id === updates.branchId);
      await supabase.from('branches').upsert({
        id: updates.branchId,
        name: foundBranch?.name || updates.branchId,
        address: foundBranch?.address || null,
      });
    }

    const dbPayload: Record<string, any> = {};
    if ('branchId' in updates && updates.branchId !== undefined) dbPayload.branch_id = updates.branchId;
    if ('shiftId' in updates && updates.shiftId !== undefined) dbPayload.shift_id = updates.shiftId;
    if ('date' in updates && updates.date !== undefined) dbPayload.date = updates.date;
    if ('checkInTime' in updates) dbPayload.check_in_time = updates.checkInTime || null;
    if ('checkOutTime' in updates) dbPayload.check_out_time = updates.checkOutTime || null;
    if ('checkInStatus' in updates) dbPayload.check_in_status = updates.checkInStatus || null;
    if ('lateMinutes' in updates) dbPayload.late_minutes = updates.lateMinutes ?? 0;
    if ('checkOutStatus' in updates) dbPayload.check_out_status = updates.checkOutStatus || null;
    if ('earlyLeaveMinutes' in updates) dbPayload.early_leave_minutes = updates.earlyLeaveMinutes ?? 0;
    if ('overtimeMinutes' in updates) dbPayload.overtime_minutes = updates.overtimeMinutes ?? 0;
    if ('note' in updates) dbPayload.note = updates.note || null;

    const { data, error } = await supabase
      .from('attendance_records')
      .update(dbPayload)
      .eq('id', recordId)
      .select('*')
      .single();

    if (error) {
      console.error('Lỗi cập nhật bản ghi chấm công trên Supabase:', error.message);
      throw new Error(error.message);
    }

    const mapped: AttendanceRecord = {
      id: data.id,
      employeeId: data.employee_id,
      employeeName: data.employee_name,
      branchId: data.branch_id,
      shiftId: data.shift_id,
      date: data.date,
      checkInTime: data.check_in_time ?? undefined,
      checkOutTime: data.check_out_time ?? undefined,
      checkInStatus: data.check_in_status ?? undefined,
      lateMinutes: data.late_minutes ?? 0,
      checkOutStatus: data.check_out_status ?? undefined,
      earlyLeaveMinutes: data.early_leave_minutes ?? 0,
      overtimeMinutes: data.overtime_minutes ?? 0,
      note: data.note ?? undefined,
      checkInPhoto: data.check_in_photo ?? undefined,
      checkOutPhoto: data.check_out_photo ?? undefined,
    };

    // Đồng bộ fallback localStorage nếu có
    const fallbackRaw = localStorage.getItem('tt_fallback_attendance_records');
    if (fallbackRaw) {
      try {
        const parsed = JSON.parse(fallbackRaw);
        if (Array.isArray(parsed)) {
          localStorage.setItem(
            'tt_fallback_attendance_records',
            JSON.stringify(parsed.map((item: any) => (item.id === recordId ? { ...item, ...updates } : item))),
          );
        }
      } catch {}
    }

    return mapped;
  }

  const all = await adapter.getAll();
  let updatedRecord: AttendanceRecord | undefined;
  const updatedList = all.map((record) => {
    if (record.id !== recordId) return record;
    updatedRecord = { ...record, ...updates };
    return updatedRecord;
  });

  if (!updatedRecord) {
    throw new Error(`Không tìm thấy bản ghi chấm công với id "${recordId}".`);
  }

  await adapter.saveAll(updatedList);
  return updatedRecord;
}

/** Xoá một bản ghi chấm công (dành cho Admin xử lý bản ghi trùng/nhầm). */
export async function deleteAttendanceRecord(recordId: string): Promise<void> {
  await adapter.removeItem(recordId);
}

/** Tạo bản ghi chấm công thủ công bởi Admin (chấm công bù / thêm mới). */
export async function createManualAttendanceRecord(params: {
  employeeId: string;
  employeeName: string;
  branchId: string;
  shift: ShiftConfig;
  date: string;
  checkInTime?: string;
  checkOutTime?: string;
  checkInStatus?: AttendanceRecord['checkInStatus'];
  lateMinutes?: number;
  checkOutStatus?: AttendanceRecord['checkOutStatus'];
  earlyLeaveMinutes?: number;
  overtimeMinutes?: number;
  note?: string;
}): Promise<AttendanceRecord> {
  await ensureSupabaseRefsExist({
    employeeId: params.employeeId,
    employeeName: params.employeeName,
    branchId: params.branchId,
    shift: params.shift,
  });

  const newRecord: AttendanceRecord = {
    id: `att_${Date.now()}`,
    employeeId: params.employeeId,
    employeeName: params.employeeName,
    branchId: params.branchId,
    shiftId: params.shift.id,
    date: params.date,
    checkInTime: params.checkInTime || undefined,
    checkOutTime: params.checkOutTime || undefined,
    checkInStatus: params.checkInStatus,
    lateMinutes: params.lateMinutes ?? 0,
    checkOutStatus: params.checkOutStatus,
    earlyLeaveMinutes: params.earlyLeaveMinutes ?? 0,
    overtimeMinutes: params.overtimeMinutes ?? 0,
    note: params.note || undefined,
  };

  if (storageMode === 'supabase') {
    const { data, error } = await supabase
      .from('attendance_records')
      .insert({
        id: newRecord.id,
        employee_id: newRecord.employeeId,
        employee_name: newRecord.employeeName,
        branch_id: newRecord.branchId,
        shift_id: newRecord.shiftId,
        date: newRecord.date,
        check_in_time: newRecord.checkInTime ?? null,
        check_out_time: newRecord.checkOutTime ?? null,
        check_in_status: newRecord.checkInStatus ?? null,
        late_minutes: newRecord.lateMinutes ?? 0,
        check_out_status: newRecord.checkOutStatus ?? null,
        early_leave_minutes: newRecord.earlyLeaveMinutes ?? 0,
        overtime_minutes: newRecord.overtimeMinutes ?? 0,
        note: newRecord.note ?? null,
      })
      .select('*')
      .single();

    if (error) {
      throw new Error(error.message);
    }

    return {
      ...newRecord,
      id: data.id,
    };
  }

  const all = await adapter.getAll();
  await adapter.saveAll([...all, newRecord]);
  return newRecord;
}

/** Lấy toàn bộ lịch sử chấm công của một nhân viên (tuỳ chọn lọc theo tháng YYYY-MM). */
export async function getRecordsForEmployee(
  employeeId: string,
  monthPrefix?: string,
): Promise<AttendanceRecord[]> {
  const all = await adapter.getAll();
  return all
    .filter((r) => {
      const matchEmp = r.employeeId === employeeId;
      const matchMonth = !monthPrefix || r.date.startsWith(monthPrefix);
      return matchEmp && matchMonth;
    })
    .sort((a, b) => b.date.localeCompare(a.date) || (b.checkInTime || '').localeCompare(a.checkInTime || ''));
}

/** Lấy bản ghi chấm công của nhân viên trong ngày hôm nay (ưu tiên ca đang mở chưa check-out). */
export async function getTodayRecordForEmployee(
  employeeId: string,
  date: string = getCurrentDateString(),
): Promise<AttendanceRecord | undefined> {
  const all = await adapter.getAll();
  const records = all.filter((r) => r.employeeId === employeeId && r.date === date);
  const openRecord = records.find((r) => !r.checkOutTime);
  if (openRecord) return openRecord;
  return records[records.length - 1];
}

/**
 * Tự động dọn dẹp các bức ảnh điểm danh cũ hơn số ngày quy định (mặc định 90 ngày).
 * Chỉ xóa dữ liệu ảnh Base64 để giải phóng dung lượng database Supabase,
 * TOÀN BỘ dữ liệu điểm danh, giờ vào, giờ ra, số phút trễ/sớm vẫn được giữ nguyên vĩnh viễn.
 */
export async function cleanUpOldPhotos(days: number = 90): Promise<number> {
  const cutoffTime = Date.now() - days * 24 * 60 * 60 * 1000;
  const cutoffDate = new Date(cutoffTime).toISOString().split('T')[0];

  let cleanedCount = 0;

  if (storageMode === 'supabase') {
    try {
      // 1. Cập nhật trên Supabase: xoá ảnh của các ngày trước cutoffDate (< 90 ngày)
      const { data, error } = await supabase
        .from('attendance_records')
        .update({ check_in_photo: null, check_out_photo: null })
        .lt('date', cutoffDate)
        .or('check_in_photo.not.is.null,check_out_photo.not.is.null')
        .select('id');

      if (!error && data) {
        cleanedCount = data.length;
      }
    } catch (err) {
      console.warn('Lỗi dọn dẹp ảnh cũ trên Supabase:', err);
    }
  }

  // 2. Dọn dẹp cả trong local cache nếu có
  try {
    const all = await adapter.getAll();
    let hasChanges = false;
    const updated = all.map((r) => {
      if (r.date < cutoffDate && (r.checkInPhoto || (r as any).checkOutPhoto)) {
        cleanedCount++;
        hasChanges = true;
        return {
          ...r,
          checkInPhoto: undefined,
          checkOutPhoto: undefined,
        };
      }
      return r;
    });

    if (hasChanges) {
      await adapter.saveAll(updated);
    }
  } catch (err) {
    console.warn('Lỗi dọn dẹp ảnh local:', err);
  }

  return cleanedCount;
}

