/**
 * ============================================================
 *  attendanceStorage.ts - Logic lưu trữ & nghiệp vụ chấm công
 * ============================================================
 * File này chịu trách nhiệm duy nhất: đọc/ghi AttendanceRecord và áp
 * dụng nghiệp vụ check-in/check-out.
 *
 * Tối ưu băng thông (Egress):
 * - Các hàm lấy danh sách / kiểm tra trạng thái KHÔNG tải cột ảnh Base64
 *   (`check_in_photo`, `check_out_photo`), chỉ lọc đúng ngày/nhân viên trên Supabase.
 * - Ảnh chỉ được tải đơn lẻ khi Admin bấm "Xem ảnh" (`getRecordPhoto`),
 *   và ảnh mới tự động upload sang Cloudinary nếu đã cấu hình.
 */
import type { AttendanceRecord, ShiftConfig } from '../types';
import { STORAGE_KEYS, type IStorageAdapter } from './storage/StorageAdapter';
import { createAdapter } from './storage/adapterFactory';
import { supabase } from './supabaseClient';
import { DEFAULT_BRANCHES } from '../constants/branches';
import { preparePhotoForStorage } from './cloudinaryService';
import {
  calculateCheckInStatus,
  calculateCheckOutStatus,
  getCurrentDateString,
  getCurrentTimeString,
} from '../utils/timeUtils';

const storageMode = import.meta.env.VITE_STORAGE_MODE || 'local';

/** Các cột tóm tắt (KHÔNG tải chuỗi ảnh để tiết kiệm 99% băng thông Supabase). */
const ATTENDANCE_SUMMARY_COLUMNS =
  'id, employee_id, employee_name, branch_id, shift_id, date, check_in_time, check_out_time, check_in_status, late_minutes, check_out_status, early_leave_minutes, overtime_minutes, note';

function mapSummaryRow(row: any): AttendanceRecord {
  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    branchId: row.branch_id,
    shiftId: row.shift_id,
    date: row.date,
    checkInTime: row.check_in_time ?? undefined,
    checkOutTime: row.check_out_time ?? undefined,
    checkInStatus: row.check_in_status ?? undefined,
    lateMinutes: row.late_minutes ?? 0,
    checkOutStatus: row.check_out_status ?? undefined,
    earlyLeaveMinutes: row.early_leave_minutes ?? 0,
    overtimeMinutes: row.overtime_minutes ?? 0,
    note: row.note ?? undefined,
  };
}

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

/** Lấy toàn bộ bản ghi chấm công (không lọc - chỉ dùng cho fallback local). */
export async function getAllAttendanceRecords(): Promise<AttendanceRecord[]> {
  if (storageMode === 'supabase') {
    const { data, error } = await supabase
      .from('attendance_records')
      .select(ATTENDANCE_SUMMARY_COLUMNS);
    if (error) {
      console.warn('Lỗi lấy bản ghi chấm công:', error.message);
      return [];
    }
    return (data || []).map(mapSummaryRow);
  }
  return adapter.getAll();
}

/** Lấy bản ghi chấm công theo tháng YYYY-MM (không tải ảnh, dùng xuất báo cáo tháng). */
export async function getAttendanceRecordsByMonth(
  year: number,
  month: number,
): Promise<AttendanceRecord[]> {
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
  if (storageMode === 'supabase') {
    const lastDay = new Date(year, month, 0).getDate();
    const startDate = `${monthPrefix}-01`;
    const endDate = `${monthPrefix}-${String(lastDay).padStart(2, '0')}`;
    const { data, error } = await supabase
      .from('attendance_records')
      .select(ATTENDANCE_SUMMARY_COLUMNS)
      .gte('date', startDate)
      .lte('date', endDate);
    if (error) {
      console.warn('Lỗi lấy dữ liệu chấm công tháng:', error.message);
      return [];
    }
    return (data || []).map(mapSummaryRow);
  }

  const all = await adapter.getAll();
  return all.filter((r) => r.date.startsWith(monthPrefix));
}

/** Lấy danh sách bản ghi chấm công theo ngày, và (tuỳ chọn) theo chi nhánh (KHÔNG tải ảnh). */
export async function getAttendanceRecords(params: {
  date: string;
  branchId?: string;
}): Promise<AttendanceRecord[]> {
  if (storageMode === 'supabase') {
    let query = supabase
      .from('attendance_records')
      .select(ATTENDANCE_SUMMARY_COLUMNS)
      .eq('date', params.date);
    if (params.branchId && params.branchId !== 'ALL') {
      query = query.eq('branch_id', params.branchId);
    }
    const { data, error } = await query;
    if (error) {
      console.warn('Lỗi lấy danh sách chấm công theo ngày:', error.message);
      return [];
    }
    return (data || []).map(mapSummaryRow);
  }

  const all = await adapter.getAll();
  return all.filter((record) => {
    const matchDate = record.date === params.date;
    const matchBranch = !params.branchId || params.branchId === 'ALL' || record.branchId === params.branchId;
    return matchDate && matchBranch;
  });
}

/** Tải 1 bức ảnh duy nhất khi Admin bấm xem ảnh (Lazy-load để tiết kiệm tối đa băng thông). */
export async function getRecordPhoto(
  recordId: string,
  type: 'check_in' | 'check_out',
): Promise<string | null> {
  if (storageMode === 'supabase') {
    const col = type === 'check_in' ? 'check_in_photo' : 'check_out_photo';
    const { data, error } = await supabase
      .from('attendance_records')
      .select(col)
      .eq('id', recordId)
      .single();

    if (!error && data && (data as any)[col]) {
      return (data as any)[col] as string;
    }

    // Fallback localStorage nếu cột check_out_photo chưa tồn tại trên Supabase
    const fallbackRaw = localStorage.getItem('tt_fallback_attendance_records');
    if (fallbackRaw) {
      try {
        const parsed = JSON.parse(fallbackRaw);
        if (Array.isArray(parsed)) {
          const found = parsed.find((item: any) => item?.id === recordId);
          const photo = type === 'check_in' ? found?.checkInPhoto : found?.checkOutPhoto;
          if (photo) return photo;
        }
      } catch {}
    }

    return null;
  }

  const all = await adapter.getAll();
  const found = all.find((r) => r.id === recordId);
  return (type === 'check_in' ? found?.checkInPhoto : found?.checkOutPhoto) ?? null;
}

/**
 * Tìm bản ghi chấm công hiện tại (chưa check-out) của một nhân viên
 * trong ngày, dùng để xác định nhân viên đang bấm Check-in hay Check-out.
 */
export async function findOpenRecordForEmployee(
  employeeId: string,
  date: string,
): Promise<AttendanceRecord | undefined> {
  if (storageMode === 'supabase') {
    const { data, error } = await supabase
      .from('attendance_records')
      .select(ATTENDANCE_SUMMARY_COLUMNS)
      .eq('employee_id', employeeId)
      .eq('date', date)
      .is('check_out_time', null)
      .limit(1);
    if (error || !data || data.length === 0) return undefined;
    return mapSummaryRow(data[0]);
  }

  const all = await adapter.getAll();
  return all.find(
    (record) => record.employeeId === employeeId && record.date === date && !record.checkOutTime,
  );
}

/**
 * Thực hiện CHECK-IN cho một nhân viên:
 * - Nếu đã cấu hình Cloudinary -> upload ảnh lên Cloudinary, chỉ lưu URL ngắn vào Supabase.
 * - Chỉ INSERT đúng 1 dòng mới lên Supabase (không kéo toàn bộ bảng về).
 */
export async function checkIn(params: {
  employeeId: string;
  employeeName: string;
  branchId: string;
  shift: ShiftConfig;
  checkInPhoto?: string;
}): Promise<AttendanceRecord> {
  await ensureSupabaseRefsExist({
    employeeId: params.employeeId,
    employeeName: params.employeeName,
    branchId: params.branchId,
    shift: params.shift,
  });

  const storedPhoto = await preparePhotoForStorage(params.checkInPhoto);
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
    checkInPhoto: storedPhoto,
  };

  if (storageMode === 'supabase') {
    const { error } = await supabase.from('attendance_records').insert({
      id: newRecord.id,
      employee_id: newRecord.employeeId,
      employee_name: newRecord.employeeName,
      branch_id: newRecord.branchId,
      shift_id: newRecord.shiftId,
      date: newRecord.date,
      check_in_time: newRecord.checkInTime ?? null,
      check_in_status: newRecord.checkInStatus ?? null,
      late_minutes: newRecord.lateMinutes ?? 0,
      check_in_photo: newRecord.checkInPhoto ?? null,
    });

    if (error) {
      throw new Error(error.message);
    }
    return newRecord;
  }

  const all = await adapter.getAll();
  await adapter.saveAll([...all, newRecord]);
  return newRecord;
}

/**
 * Thực hiện CHECK-OUT cho một bản ghi đã tồn tại:
 * - Nếu đã cấu hình Cloudinary -> upload ảnh lên Cloudinary, chỉ lưu URL ngắn vào Supabase.
 * - Chỉ UPDATE đúng 1 dòng theo id (không kéo toàn bộ bảng về).
 */
export async function checkOut(params: {
  recordId: string;
  shift: ShiftConfig;
  checkOutPhoto?: string;
}): Promise<AttendanceRecord> {
  const storedPhoto = await preparePhotoForStorage(params.checkOutPhoto);
  const checkOutTime = getCurrentTimeString();
  const { status, earlyLeaveMinutes, overtimeMinutes } = calculateCheckOutStatus(
    params.shift,
    checkOutTime,
  );

  if (storageMode === 'supabase') {
    const updatePayload: Record<string, any> = {
      check_out_time: checkOutTime,
      check_out_status: status,
      early_leave_minutes: earlyLeaveMinutes,
      overtime_minutes: overtimeMinutes,
      check_out_photo: storedPhoto ?? null,
    };

    let { data, error } = await supabase
      .from('attendance_records')
      .update(updatePayload)
      .eq('id', params.recordId)
      .select(ATTENDANCE_SUMMARY_COLUMNS)
      .single();

    if (error && error.message?.includes('check_out_photo')) {
      const { check_out_photo: _, ...withoutPhoto } = updatePayload;
      const retry = await supabase
        .from('attendance_records')
        .update(withoutPhoto)
        .eq('id', params.recordId)
        .select(ATTENDANCE_SUMMARY_COLUMNS)
        .single();
      data = retry.data;
      error = retry.error;

      if (!error && storedPhoto) {
        try {
          const fallbackRaw = localStorage.getItem('tt_fallback_attendance_records');
          const parsed = fallbackRaw ? JSON.parse(fallbackRaw) : [];
          const list = Array.isArray(parsed) ? parsed : [];
          const next = list.filter((i: any) => i?.id !== params.recordId);
          next.push({ id: params.recordId, checkOutPhoto: storedPhoto });
          localStorage.setItem('tt_fallback_attendance_records', JSON.stringify(next));
        } catch {}
      }
    }

    if (error || !data) {
      throw new Error(
        error?.message || `Không tìm thấy bản ghi chấm công với id "${params.recordId}" để check-out.`,
      );
    }

    return {
      ...mapSummaryRow(data),
      checkOutPhoto: storedPhoto,
    };
  }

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
      checkOutPhoto: storedPhoto,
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
    if ('checkInPhoto' in updates) dbPayload.check_in_photo = updates.checkInPhoto ?? null;
    if ('checkOutPhoto' in updates) dbPayload.check_out_photo = updates.checkOutPhoto ?? null;

    const { data, error } = await supabase
      .from('attendance_records')
      .update(dbPayload)
      .eq('id', recordId)
      .select(ATTENDANCE_SUMMARY_COLUMNS)
      .single();

    if (error) {
      console.error('Lỗi cập nhật bản ghi chấm công trên Supabase:', error.message);
      throw new Error(error.message);
    }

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

    return mapSummaryRow(data);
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
      .select(ATTENDANCE_SUMMARY_COLUMNS)
      .single();

    if (error) {
      throw new Error(error.message);
    }

    return mapSummaryRow(data);
  }

  const all = await adapter.getAll();
  await adapter.saveAll([...all, newRecord]);
  return newRecord;
}

/** Lấy toàn bộ lịch sử chấm công của một nhân viên theo tháng YYYY-MM (KHÔNG tải ảnh). */
export async function getRecordsForEmployee(
  employeeId: string,
  monthPrefix?: string,
): Promise<AttendanceRecord[]> {
  if (storageMode === 'supabase') {
    let query = supabase
      .from('attendance_records')
      .select(ATTENDANCE_SUMMARY_COLUMNS)
      .eq('employee_id', employeeId);

    if (monthPrefix) {
      const [yStr, mStr] = monthPrefix.split('-');
      const year = Number(yStr);
      const month = Number(mStr);
      if (year && month) {
        const lastDay = new Date(year, month, 0).getDate();
        query = query
          .gte('date', `${monthPrefix}-01`)
          .lte('date', `${monthPrefix}-${String(lastDay).padStart(2, '0')}`);
      }
    }

    const { data, error } = await query
      .order('date', { ascending: false })
      .order('check_in_time', { ascending: false });

    if (error) {
      console.warn('Lỗi lấy lịch sử nhân viên:', error.message);
      return [];
    }
    return (data || []).map(mapSummaryRow);
  }

  const all = await adapter.getAll();
  return all
    .filter((r) => {
      const matchEmp = r.employeeId === employeeId;
      const matchMonth = !monthPrefix || r.date.startsWith(monthPrefix);
      return matchEmp && matchMonth;
    })
    .sort((a, b) => b.date.localeCompare(a.date) || (b.checkInTime || '').localeCompare(a.checkInTime || ''));
}

/** Lấy bản ghi chấm công của nhân viên trong ngày hôm nay (KHÔNG tải ảnh). */
export async function getTodayRecordForEmployee(
  employeeId: string,
  date: string = getCurrentDateString(),
): Promise<AttendanceRecord | undefined> {
  if (storageMode === 'supabase') {
    const { data, error } = await supabase
      .from('attendance_records')
      .select(ATTENDANCE_SUMMARY_COLUMNS)
      .eq('employee_id', employeeId)
      .eq('date', date);

    if (error || !data || data.length === 0) return undefined;
    const records = data.map(mapSummaryRow);
    const openRecord = records.find((r) => !r.checkOutTime);
    return openRecord || records[records.length - 1];
  }

  const all = await adapter.getAll();
  const records = all.filter((r) => r.employeeId === employeeId && r.date === date);
  const openRecord = records.find((r) => !r.checkOutTime);
  if (openRecord) return openRecord;
  return records[records.length - 1];
}

const LAST_CLEANUP_KEY = 'tt_last_photo_cleanup';

/**
 * Tự động dọn dẹp ảnh Base64 cũ trên Supabase (> N ngày, mặc định 30 ngày).
 * Chỉ chạy tối đa 1 lần/ngày trên trình duyệt, KHÔNG tải toàn bảng về,
 * và KHÔNG xoá link ảnh Cloudinary (`https://...`).
 */
export async function cleanUpOldPhotos(days: number = 30): Promise<number> {
  const today = getCurrentDateString();
  if (localStorage.getItem(LAST_CLEANUP_KEY) === today) {
    return 0;
  }

  const count = await cleanUpLegacyBase64Photos(days);
  localStorage.setItem(LAST_CLEANUP_KEY, today);
  return count;
}

/**
 * Dọn dẹp trực tiếp các ảnh Base64 cũ đang lưu trên Supabase (`data:...`),
 * giữ nguyên link Cloudinary (`https://...`) và toàn bộ dữ liệu giờ công.
 * `olderThanDays = 0` sẽ xoá toàn bộ ảnh Base64 cũ trên Supabase (trước ngày mai).
 */
export async function cleanUpLegacyBase64Photos(olderThanDays: number = 30): Promise<number> {
  const cutoffTime =
    olderThanDays <= 0
      ? Date.now() + 24 * 60 * 60 * 1000
      : Date.now() - olderThanDays * 24 * 60 * 60 * 1000;
  const cutoffDate = new Date(cutoffTime).toISOString().split('T')[0];

  let cleanedCount = 0;

  if (storageMode === 'supabase') {
    try {
      const { data: inData, error: inErr } = await supabase
        .from('attendance_records')
        .update({ check_in_photo: null })
        .lt('date', cutoffDate)
        .like('check_in_photo', 'data:%')
        .select('id');

      if (!inErr && inData) {
        cleanedCount += inData.length;
      }

      const { data: outData, error: outErr } = await supabase
        .from('attendance_records')
        .update({ check_out_photo: null })
        .lt('date', cutoffDate)
        .like('check_out_photo', 'data:%')
        .select('id');

      if (!outErr && outData) {
        cleanedCount += outData.length;
      }
    } catch (err) {
      console.warn('Lỗi dọn dẹp ảnh Base64 cũ trên Supabase:', err);
    }
    return cleanedCount;
  }

  // Chế độ local: chỉ dọn dẹp khi đang chạy localStorage
  try {
    const all = await adapter.getAll();
    let hasChanges = false;
    const updated = all.map((r) => {
      const hasLegacyIn = r.checkInPhoto?.startsWith('data:');
      const hasLegacyOut = r.checkOutPhoto?.startsWith('data:');
      if (r.date < cutoffDate && (hasLegacyIn || hasLegacyOut)) {
        cleanedCount++;
        hasChanges = true;
        return {
          ...r,
          checkInPhoto: hasLegacyIn ? undefined : r.checkInPhoto,
          checkOutPhoto: hasLegacyOut ? undefined : r.checkOutPhoto,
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
