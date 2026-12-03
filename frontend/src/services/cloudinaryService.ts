/**
 * cloudinaryService.ts
 * --------------------
 * Tải ảnh điểm danh lên Cloudinary (Unsigned Upload) để Supabase không phải
 * lưu chuỗi Base64, giảm tối đa dung lượng Database & băng thông (Egress).
 */

export interface CloudinaryConfig {
  cloudName: string;
  uploadPreset: string;
}

const LOCAL_CLOUDINARY_CONFIG_KEY = 'tt_cloudinary_config';

/** Lấy cấu hình Cloudinary từ biến môi trường (.env / Vercel) hoặc bộ nhớ cục bộ. */
export function getCloudinaryConfig(): CloudinaryConfig | null {
  const envCloudName = (import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || '').trim();
  const envPreset = (import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || '').trim();

  if (envCloudName && envPreset) {
    return { cloudName: envCloudName, uploadPreset: envPreset };
  }

  try {
    const raw = localStorage.getItem(LOCAL_CLOUDINARY_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.cloudName?.trim() && parsed?.uploadPreset?.trim()) {
        return {
          cloudName: parsed.cloudName.trim(),
          uploadPreset: parsed.uploadPreset.trim(),
        };
      }
    }
  } catch {
    // Bỏ qua lỗi đọc localStorage
  }

  return null;
}

export function isCloudinaryConfigured(): boolean {
  return getCloudinaryConfig() !== null;
}

export function saveLocalCloudinaryConfig(config: CloudinaryConfig | null): void {
  if (!config || !config.cloudName.trim() || !config.uploadPreset.trim()) {
    localStorage.removeItem(LOCAL_CLOUDINARY_CONFIG_KEY);
    return;
  }
  localStorage.setItem(
    LOCAL_CLOUDINARY_CONFIG_KEY,
    JSON.stringify({
      cloudName: config.cloudName.trim(),
      uploadPreset: config.uploadPreset.trim(),
    }),
  );
}

/** Chuyển chuỗi Data URL (Base64 JPEG) sang Blob để gửi FormData lên Cloudinary. */
function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64Data] = dataUrl.split(',');
  const mimeMatch = header?.match(/data:(.*?);base64/);
  const mimeType = mimeMatch?.[1] || 'image/jpeg';
  const binary = atob(base64Data || '');
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

/**
 * Tải ảnh chụp điểm danh lên Cloudinary.
 * Trả về secure_url (URL HTTPS ngắn ~80 ký tự) để lưu vào Supabase.
 */
export async function uploadAttendancePhotoToCloudinary(
  photoDataUrl: string,
  configOverride?: CloudinaryConfig,
): Promise<string> {
  if (!photoDataUrl) {
    throw new Error('Không có dữ liệu ảnh để tải lên.');
  }

  // Nếu đã là URL web thì giữ nguyên
  if (photoDataUrl.startsWith('http://') || photoDataUrl.startsWith('https://')) {
    return photoDataUrl;
  }

  const config = configOverride || getCloudinaryConfig();
  if (!config) {
    throw new Error('Chưa cấu hình Cloudinary.');
  }

  const formData = new FormData();
  formData.append('file', dataUrlToBlob(photoDataUrl), `att_${Date.now()}.jpg`);
  formData.append('upload_preset', config.uploadPreset);

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`,
    {
      method: 'POST',
      body: formData,
    },
  );

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errJson = await response.json();
      if (errJson?.error?.message) detail = errJson.error.message;
    } catch {}
    throw new Error(`Tải ảnh lên Cloudinary thất bại: ${detail}`);
  }

  const result = await response.json();
  if (!result?.secure_url) {
    throw new Error('Cloudinary không trả về đường dẫn ảnh.');
  }

  return result.secure_url as string;
}

/**
 * Chuẩn hoá giá trị ảnh trước khi lưu:
 * - Nếu đã cấu hình Cloudinary -> upload lên Cloudinary và trả về URL ngắn.
 * - Nếu chưa cấu hình hoặc upload lỗi -> trả lại ảnh Base64 nén (~15KB) để không làm gián đoạn chấm công.
 */
export async function preparePhotoForStorage(photoBase64?: string): Promise<string | undefined> {
  if (!photoBase64) return undefined;
  if (!isCloudinaryConfigured()) return photoBase64;

  try {
    return await uploadAttendancePhotoToCloudinary(photoBase64);
  } catch (err) {
    console.warn('Upload Cloudinary thất bại, tạm lưu ảnh nén để không gián đoạn chấm công:', err);
    return photoBase64;
  }
}
