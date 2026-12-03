import { useState } from 'react';
import { Cloud, Trash2, X, CheckCircle2, AlertCircle } from 'lucide-react';
import {
  getCloudinaryConfig,
  saveLocalCloudinaryConfig,
} from '../services/cloudinaryService';
import { cleanUpLegacyBase64Photos } from '../services/attendanceStorage';

interface PhotoStorageModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Modal quản lý lưu trữ ảnh (Cloudinary) & dọn dẹp ảnh Base64 cũ trên Supabase
 * giúp giảm tối đa dung lượng và băng thông (Egress) cho Supabase Free.
 */
export function PhotoStorageModal({ isOpen, onClose }: PhotoStorageModalProps) {
  const envConfigured = Boolean(
    import.meta.env.VITE_CLOUDINARY_CLOUD_NAME?.trim() &&
      import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET?.trim(),
  );
  const currentConfig = getCloudinaryConfig();

  const [cloudName, setCloudName] = useState(currentConfig?.cloudName || '');
  const [uploadPreset, setUploadPreset] = useState(currentConfig?.uploadPreset || '');
  const [isCleaning, setIsCleaning] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  if (!isOpen) return null;

  const handleSaveLocal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloudName.trim() || !uploadPreset.trim()) {
      saveLocalCloudinaryConfig(null);
      setNotice({ type: 'success', message: 'Đã xoá cấu hình Cloudinary cục bộ trên máy này.' });
      return;
    }
    saveLocalCloudinaryConfig({ cloudName: cloudName.trim(), uploadPreset: uploadPreset.trim() });
    setNotice({
      type: 'success',
      message: 'Đã lưu cấu hình Cloudinary cho trình duyệt này! Để áp dụng cho mọi máy nhân viên, hãy thêm 2 mã này vào Vercel / file .env.',
    });
  };

  const handleCleanup = async (days: number, label: string) => {
    setIsCleaning(true);
    setNotice(null);
    try {
      const count = await cleanUpLegacyBase64Photos(days);
      setNotice({
        type: 'success',
        message:
          count > 0
            ? `Đã giải phóng ${count} ảnh Base64 cũ (${label}) khỏi Supabase. Dữ liệu giờ vào/ra vẫn giữ nguyên 100%!`
            : `Không có ảnh Base64 cũ nào (${label}) cần dọn trên Supabase.`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Lỗi khi dọn dẹp ảnh cũ.',
      });
    } finally {
      setIsCleaning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-3xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-2xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-primary)] text-white">
              <Cloud size={20} />
            </span>
            <div>
              <h2 className="font-display text-base font-bold text-[var(--color-ink)]">
                Lưu trữ ảnh (Cloudinary) & Tiết kiệm Supabase
              </h2>
              <p className="text-xs text-[var(--color-ink-soft)]">
                Chuyển ảnh điểm danh sang Cloudinary (25 GB miễn phí) & dọn ảnh cũ trên Supabase
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--color-ink-soft)] hover:bg-[var(--color-bg)] cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-4 space-y-5">
          {notice && (
            <div
              className={`flex items-start gap-2 rounded-xl p-3 text-xs font-medium ${
                notice.type === 'success'
                  ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {notice.type === 'success' ? (
                <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
              ) : (
                <AlertCircle size={16} className="shrink-0 mt-0.5" />
              )}
              <span>{notice.message}</span>
            </div>
          )}

          {/* Trạng thái Cloudinary */}
          <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--color-ink)]">
                1. Kết nối Cloudinary (lưu ảnh miễn phí ngoài Supabase)
              </span>
              {currentConfig ? (
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                  {envConfigured ? 'Đã bật toàn hệ thống (.env)' : 'Đã bật trên máy này'}
                </span>
              ) : (
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-semibold text-amber-800">
                  Chưa gắn mã Cloudinary
                </span>
              )}
            </div>

            <div className="rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)] p-3 text-[11px] text-[var(--color-ink-soft)] space-y-1 leading-relaxed">
              <p className="font-semibold text-[var(--color-ink)]">
                Cách lấy 2 mã Cloudinary miễn phí trong 2 phút:
              </p>
              <p>
                • Bước 1: Đăng ký miễn phí tại <span className="font-mono text-[var(--color-ink)]">cloudinary.com</span> → chép <strong>Cloud Name</strong> ở trang chủ Dashboard.
              </p>
              <p>
                • Bước 2: Vào <strong>Settings → Upload → Upload presets → Add upload preset</strong> → chọn Signing Mode là <strong>Unsigned</strong> rồi bấm Save → chép tên Preset.
              </p>
              <p>
                • Bước 3: Gửi tôi 2 mã này (hoặc thêm <span className="font-mono">VITE_CLOUDINARY_CLOUD_NAME</span> &amp; <span className="font-mono">VITE_CLOUDINARY_UPLOAD_PRESET</span> trên Vercel) để mọi điện thoại nhân viên tự đẩy ảnh lên Cloudinary.
              </p>
            </div>

            {!envConfigured && (
              <form onSubmit={handleSaveLocal} className="space-y-2.5 pt-1">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={cloudName}
                    onChange={(e) => setCloudName(e.target.value)}
                    placeholder="Cloud Name (vd: dxy123abc)"
                    className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 font-mono text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
                  />
                  <input
                    type="text"
                    value={uploadPreset}
                    onChange={(e) => setUploadPreset(e.target.value)}
                    placeholder="Upload Preset (Unsigned)"
                    className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 font-mono text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-primary)]"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-xl bg-[var(--color-primary)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--color-primary-dark)] cursor-pointer"
                >
                  Lưu thử trên trình duyệt này
                </button>
              </form>
            )}
          </div>

          {/* Dọn dẹp ảnh Base64 cũ trên Supabase */}
          <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg)] p-4 space-y-3">
            <div>
              <h3 className="text-xs font-bold text-[var(--color-ink)]">
                2. Dọn ảnh Base64 cũ đang nằm trong Supabase
              </h3>
              <p className="mt-1 text-[11px] text-[var(--color-ink-soft)] leading-relaxed">
                Chỉ xoá dữ liệu ảnh nặng dạng Base64 đã lưu trực tiếp trong Supabase để giải phóng dung lượng. Link ảnh Cloudinary và toàn bộ dữ liệu ngày giờ công, đi trễ, tăng ca được giữ nguyên 100%.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isCleaning}
                onClick={() => handleCleanup(30, 'cũ hơn 30 ngày')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-xs font-semibold text-[var(--color-ink)] hover:border-[var(--color-primary)] disabled:opacity-50 cursor-pointer"
              >
                <Trash2 size={13} />
                <span>Dọn ảnh &gt; 30 ngày</span>
              </button>
              <button
                type="button"
                disabled={isCleaning}
                onClick={() => handleCleanup(7, 'cũ hơn 7 ngày')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-xs font-semibold text-[var(--color-ink)] hover:border-[var(--color-primary)] disabled:opacity-50 cursor-pointer"
              >
                <Trash2 size={13} />
                <span>Dọn ảnh &gt; 7 ngày</span>
              </button>
              <button
                type="button"
                disabled={isCleaning}
                onClick={() => {
                  if (
                    window.confirm(
                      'Bạn chắc chắn muốn xoá toàn bộ ảnh Base64 cũ trên Supabase? Dữ liệu giờ vào/ra vẫn giữ nguyên.',
                    )
                  ) {
                    handleCleanup(0, 'tất cả ảnh cũ');
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 cursor-pointer"
              >
                <Trash2 size={13} />
                <span>Xoá toàn bộ ảnh Base64 cũ</span>
              </button>
            </div>
          </div>
        </div>

        <div className="mt-5 flex justify-end border-t border-[var(--color-border)] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-zinc-800 px-5 py-2 text-xs font-semibold text-white hover:bg-black cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
