/**
 * KPI Engine - tính thuần, không Prisma/Next.js.
 * Đổi quy tắc tại settings.ts; tất cả hàm public giữ tương thích V1.
 * API truyền context.position (mã vị trí) để áp dụng ghi đè theo nhân sự.
 */
import { KPI_GLOBAL_SETTINGS, getKpiJobSetting } from './settings';
import type { KpiJob } from './settings';
export type { KpiJob } from './settings';

export interface KpiContext { position?: string | null }
export interface KpiTask {
  id: string;
  duration?: number | null;
  editExtraDuration?: number | null;
  isReject?: boolean | null;
  isRework?: boolean | null;
  channelId?: string | null;
  channel?: { id?: string | null; name?: string | null } | null;
}
export interface KpiLog {
  id: string;
  taskId: string;
  userId?: string | null;
  action: string;
  details?: string | null;
  jobCategory?: string | null;
  createdAt: Date | string;
  task?: KpiTask | null;
}
export interface KpiTargetLine {
  channelId?: string | null;
  jobCategory?: string | null;
  job?: string | null;
  duration?: number | null;
  targetCount?: number | null;
  isRework?: boolean | null;
  actualCount?: number;
  actualMinutes?: number;
}
const upper = (value: unknown) => String(value ?? '').trim().toUpperCase();
const lower = (value: unknown) => String(value ?? '').toLocaleLowerCase('vi');

/** Chỉ cho phép dấu hiệu thực tế của từng khâu; không tự tính PRJ/Audio thành EDIT. */
export function getCountedJob(
  log: Pick<KpiLog, 'action' | 'details' | 'jobCategory'> & { task?: { isReject?: boolean | null } | null },
  context: KpiContext = {},
): KpiJob | null {
  if (KPI_GLOBAL_SETTINGS.excludeRejectedTask && log.task?.isReject) return null;
  const detail = lower(log.details);
  if (KPI_GLOBAL_SETTINGS.deletedEvidence.test(detail) || KPI_GLOBAL_SETTINGS.progressOnlyEvidence.test(detail)) return null;
  const declaredJob = upper(log.jobCategory);
  const action = upper(log.action);
  const candidates = KPI_GLOBAL_SETTINGS.detectOrder;
  for (const job of candidates) {
    const setting = getKpiJobSetting(job, context.position);
    if (!setting.enabled || !setting.actions.includes(action)) continue;
    if (job === 'MANUAL') {
      if (declaredJob && declaredJob !== 'MANUAL' && declaredJob !== 'GENERAL') continue;
    } else if (declaredJob && declaredJob !== job) continue;
    if (setting.evidence.some(pattern => pattern.test(detail))) return job;
  }
  return null;
}

function getRejectedTaskJobs(logs: KpiLog[]): Set<string> {
  const result = new Set<string>();
  for (const log of logs) {
    const action = upper(log.action);
    if (!(KPI_GLOBAL_SETTINGS.rejectActions as readonly string[]).includes(action)) continue;
    const job = KPI_GLOBAL_SETTINGS.rejectJobForAction[action] || upper(log.jobCategory) || 'GENERAL';
    result.add(`${log.taskId}_${job}`);
  }
  return result;
}
export interface CountedKpiLog extends KpiLog {
  kpiJob: KpiJob;
  isCounted: boolean;
  typeStr: string;
}

/** Tính trên tập log ĐÃ được API lọc theo đúng khoảng tuần, kèm reject liên quan. */
export function selectKpiLogs(logs: KpiLog[], context: KpiContext = {}): CountedKpiLog[] {
  const rejected = getRejectedTaskJobs(logs);
  const seen = new Set<string>();
  return [...logs]
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id.localeCompare(b.id))
    .flatMap(log => {
      const job = getCountedJob(log, context);
      if (!job || !log.task) return [];
      if (rejected.has(`${log.taskId}_${job}`) || rejected.has(`${log.taskId}_GENERAL`)) return [];
      const setting = getKpiJobSetting(job, context.position);
      const key = setting.dedupe === 'PER_LOG'
        ? `LOG_${log.id}`
        : `${log.userId ?? ''}_${log.taskId}_${job}`;
      const isCounted = !seen.has(key);
      if (isCounted) seen.add(key);
      return [{ ...log, kpiJob: job, isCounted, typeStr: 'Báo cáo' }];
    });
}
export function selectProductionLogs(logs: KpiLog[], context: KpiContext = {}): CountedKpiLog[] {
  return selectKpiLogs(logs, context).filter(log => log.isCounted);
}
export function getKpiMinutes(task: KpiTask, job: KpiJob, context: KpiContext = {}): number {
  const base = Math.max(0, Number(task.duration) || 0);
  const setting = getKpiJobSetting(job, context.position);
  const extra = setting.includeExtraDuration ? Math.max(0, Number(task.editExtraDuration) || 0) : 0;
  return base + extra;
}
function parseTargetDetails(input: unknown): KpiTargetLine[] {
  let raw: unknown = input;
  try { if (typeof input === 'string') raw = JSON.parse(input); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  return raw.map(value => ({ ...value, actualCount: 0, actualMinutes: 0 }));
}
export interface KpiCalculation {
  percent: number;
  actualCount: number;
  targetDetails: KpiTargetLine[];
  totalTargetMinutes: number;
  totalActualMinutes: number;
  logs: CountedKpiLog[];
}

/** Smart Target ưu tiên kênh cụ thể > kênh chung, trùng phút > còn chỉ tiêu > cùng khâu. */
export function calculateKpiForUser(
  logs: KpiLog[], targetValue: number, rawTargetDetails: unknown,
  context: KpiContext = {},
): KpiCalculation {
  const validLogs = selectKpiLogs(logs, context);
  const counted = validLogs.filter(log => log.isCounted);
  const targetDetails = parseTargetDetails(rawTargetDetails);
  const actualCount = counted.length;
  const totalTargetMinutes = targetDetails.reduce((sum, t) =>
    sum + (Number(t.targetCount) || 0) * (Number(t.duration) || 0), 0);
  let totalActualMinutes = 0;

  // Giữ nguyên hành vi V1: chỉ cộng phút nếu kỳ có targetDetails.
  if (targetDetails.length) {
    for (const log of counted) {
      if (!log.task) continue;
      const task = log.task;
      const job = log.kpiJob;
      const minutes = getKpiMinutes(task, job, context);
      const channelId = task.channel?.id || task.channelId;
      const taskRework = Boolean(task.isRework);
      const jobSetting = getKpiJobSetting(job, context.position);
      const find = (specific: boolean) => {
        const candidates = targetDetails.filter(t => {
          const channelMatch = specific ? t.channelId === channelId : !t.channelId;
          const targetJob = upper(t.jobCategory || t.job || 'CONTENT');
          const jobMatch = targetJob === job;
          const reworkMatch = !jobSetting.matchRework || Boolean(t.isRework) === taskRework;
          return channelMatch && jobMatch && reworkMatch;
        });
        return candidates.find(t => Number(t.duration) === minutes && (t.actualCount || 0) < Number(t.targetCount))
          || candidates.find(t => Number(t.duration) === minutes)
          || candidates.find(t => (t.actualCount || 0) < Number(t.targetCount))
          || candidates[0];
      };
      const match = find(true) || find(false);
      if (match) {
        match.actualCount = (match.actualCount || 0) + 1;
        match.actualMinutes = (match.actualMinutes || 0) + minutes;
      }
      totalActualMinutes += minutes;
    }
  }
  const percent = targetDetails.length
    ? totalTargetMinutes > 0 ? Math.round(totalActualMinutes / totalTargetMinutes * 100) : 0
    : targetValue > 0 ? Math.round(actualCount / targetValue * 100) : 0;
  return { percent, actualCount, targetDetails, totalTargetMinutes, totalActualMinutes, logs: validLogs };
}
