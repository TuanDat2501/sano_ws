/**
 * KPI SETTINGS - một nơi duy nhất điều chỉnh quy tắc theo vị trí (position) và khâu (jobCategory).
 * `position` là MÃ VỊ TRÍ NGHIỆP VỤ do API truyền vào (không bắt buộc trùng role phân quyền).
 * Sửa cấu hình ở đây, không sửa engine.ts.
 *
 * Lưu ý: thay đổi quy tắc sẽ ảnh hưởng kỳ cũ nếu KPI được tính lại từ TaskLog.
 * Để giữ nguyên số liệu đã chốt, cần snapshot hoặc version rule theo kỳ.
 */
export const KPI_JOBS = ['CONTENT', 'EDIT', 'ANIMATION', 'PUBLISH', 'MANUAL'] as const;
export type KpiJob = typeof KPI_JOBS[number];

export type DedupeMode = 'TASK_USER_JOB' | 'PER_LOG';
export interface KpiJobSetting {
  /** Có tính KPI khâu này không. */
  enabled: boolean;
  /** Các action được chấp nhận, thường chỉ DAILY_REPORT. */
  actions: readonly string[];
  /** Dấu hiệu mô tả của sản phẩm hợp lệ; dữ liệu lịch sử vẫn dựa trên details. */
  evidence: readonly RegExp[];
  /** Có cộng editExtraDuration vào duration của Task không. */
  includeExtraDuration: boolean;
  /** Có bắt buộc khớp mới/sửa trong Smart Target không. */
  matchRework: boolean;
  /** Một sản phẩm trên mỗi Task/người/khâu hay từng log. */
  dedupe: DedupeMode;
}

/** Luật loại trừ dùng chung, ưu tiên hơn mọi job/position override. */
export const KPI_GLOBAL_SETTINGS = {
  deletedEvidence: /gỡ\s*\/\s*xóa|go\s*\/\s*xoa/i,
  // Không loại Audio / PRJ thô / PRJ chính ở tầng global.
  // Chỉ tính khi khớp evidence của khâu và action hợp lệ.
  progressOnlyEvidence: /(?!)/,
  rejectActions: ['REJECT_TASK', 'REJECT_CONTENT'],
  rejectJobForAction: {
    REJECT_CONTENT: 'CONTENT', REJECT_EDIT: 'EDIT', REJECT_ANIMATION: 'ANIMATION',
  } as Record<string, KpiJob>,
  /** Có tiếp tục chặn sản phẩm khi Task.isReject=true. */
  excludeRejectedTask: true,
  /** Thứ tự ưu tiên khi details có nhiều dấu hiệu. */
  detectOrder: ['PUBLISH', 'EDIT', 'CONTENT', 'ANIMATION', 'MANUAL'] as readonly KpiJob[],
};

export const KPI_JOB_SETTINGS: Record<KpiJob, KpiJobSetting> = {
  CONTENT: {
    enabled: true, actions: ['DAILY_REPORT'],
    evidence: [/kịch\s*bản|kich\s*ban|bố\s*cục|bo\s*cuc/i],
    includeExtraDuration: false, matchRework: true, dedupe: 'TASK_USER_JOB',
  },
  EDIT: {
    enabled: true, actions: ['DAILY_REPORT'],
    evidence: [
      /video\s*render/i,
      /prj\s*chính|prj\s*chinh|dựng\s*chính|dung\s*chinh|link\s*project/i,
      /prj\s*thô|prj\s*tho|rough\s*project/i,
      /audio|âm\s*thanh|am\s*thanh/i,
    ],
    includeExtraDuration: true, matchRework: true, dedupe: 'TASK_USER_JOB',
  },
  ANIMATION: {
    enabled: true, actions: ['DAILY_REPORT'],
    evidence: [/chuyển\s*động|chuyen\s*dong/i],
    includeExtraDuration: false, matchRework: true, dedupe: 'TASK_USER_JOB',
  },
  PUBLISH: {
    enabled: true, actions: ['DAILY_REPORT'],
    evidence: [/thumbnail|thumb/i, /đã\s*đăng|da\s*dang|video\s*đã\s*đăng|video\s*da\s*dang/i],
    includeExtraDuration: true, matchRework: false, dedupe: 'TASK_USER_JOB',
  },
  MANUAL: {
    enabled: true, actions: ['DAILY_REPORT'],
    evidence: [/gán\s*thủ\s*công|gan\s*thu\s*cong/i],
    includeExtraDuration: false, matchRework: true, dedupe: 'PER_LOG',
  },
};

/**
 * Ghi đè theo mã vị trí (ví dụ: 'EDITOR', 'LEADER', 'CONTENT_CREATOR').
 * Chỉ ghi những trường cần khác mặc định; các trường còn lại kế thừa KPI_JOB_SETTINGS.
 * KHÔNG tự đặt luật khác mặc định cho vị trí bất kỳ khi chưa thống nhất nghiệp vụ.
 *
 * Ví dụ để bật thêm phút nối bài cho ANIMATION ở vị trí MOTION_DESIGNER:
 * MOTION_DESIGNER: { ANIMATION: { includeExtraDuration: true } },
 *
 * Ví dụ không tính MANUAL cho vị trí LEADER:
 * LEADER: { MANUAL: { enabled: false } },
 */
export const KPI_POSITION_SETTINGS: Record<string, Partial<Record<KpiJob, Partial<KpiJobSetting>>>> = {
  // EDITOR: { EDIT: { includeExtraDuration: true } },
};

export function getKpiJobSetting(job: KpiJob, position?: string | null): KpiJobSetting {
  const key = String(position || '').trim().toUpperCase();
  return { ...KPI_JOB_SETTINGS[job], ...(KPI_POSITION_SETTINGS[key]?.[job] ?? {}) };
}
