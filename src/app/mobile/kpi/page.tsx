"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import { Activity, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Clock3, ExternalLink, FileCheck2, Loader2, RefreshCw, Target, Tv } from "lucide-react";

// Chỉ dùng API KPI cá nhân của hệ thống hiện tại, không tính lại KPI ở frontend.
type TargetDetail = { channelId?: string; channelName?: string; jobCategory?: string; job?: string; duration?: number; isRework?: boolean; targetCount?: number; actualCount?: number; actualMinutes?: number };
type TaskRef = { title?: string; duration?: number; editExtraDuration?: number; isRework?: boolean; channel?: { name?: string }; scriptLink?: string; storyboardLink?: string; audioLink?: string; roughProjectLink?: string; videoLink?: string; animationLink?: string; thumbnailLink?: string; publishLink?: string };
type KpiLog = { id: string; action?: string; details?: string; jobCategory?: string; createdAt: string; isCounted?: boolean; task?: TaskRef | null };
type KpiData = { userId: string; fullName: string; role?: string; teamName?: string; targetValue?: number; actualValue?: number; percent?: number; totalTargetMinutes?: number; totalActualMinutes?: number; targetDetails?: TargetDetail[]; logs?: KpiLog[] };

const fmt = (value: unknown) => (Number(value) || 0).toLocaleString("vi-VN");
const pad = (n: number) => String(n).padStart(2, "0");

function vietnamToday() {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value || "0");
  return { year: get("year"), month: get("month"), day: get("day") };
}

// Đồng bộ với cách chia tuần cắt biên tháng tại API KPI, kể cả tháng bắt đầu Chủ Nhật.
function getWeeks(year: number, month: number) {
  const totalDays = new Date(year, month, 0, 12).getDate();
  const firstWeekday = new Date(year, month - 1, 1, 12).getDay();
  const firstEnd = firstWeekday === 0 ? 8 : 1 + (7 - firstWeekday);
  const remaining = totalDays - firstEnd;
  const count = 1 + (remaining > 0 ? Math.ceil(remaining / 7) : 0);
  return Array.from({ length: count }, (_, i) => {
    const index = i + 1;
    const start = index === 1 ? (firstWeekday === 0 ? 2 : 1) : firstEnd + (index - 2) * 7 + 1;
    const end = index === 1 ? firstEnd : Math.min(start + 6, totalDays);
    return { number: index, start, end, label: `Tuần ${index} · ${pad(start)}/${pad(month)} – ${pad(end)}/${pad(month)}` };
  });
}

function initialPeriod() {
  const now = vietnamToday();
  if (now.day === 1 && new Date(now.year, now.month - 1, 1, 12).getDay() === 0) {
    const prev = new Date(now.year, now.month - 2, 1, 12);
    const year = prev.getFullYear(), month = prev.getMonth() + 1;
    const weeks = getWeeks(year, month);
    return { year, month, week: weeks[weeks.length - 1].number };
  }
  const weeks = getWeeks(now.year, now.month);
  const current = weeks.find(w => now.day >= w.start && now.day <= w.end) || weeks[0];
  return { year: now.year, month: now.month, week: current.number };
}

const JOB_LABELS: Record<string, string> = { CONTENT: "Kịch bản", EDIT: "Dựng video", EDITOR: "Dựng video", ANIMATION: "Chuyển động", ANIMATOR: "Chuyển động", PUBLISH: "Quản lý kênh", PUBLISHER: "Quản lý kênh", MANUAL: "Gán thủ công" };
function getJob(log: KpiLog): string {
  const category = String(log.jobCategory || "").toUpperCase();
  if (JOB_LABELS[category]) return JOB_LABELS[category];
  const details = String(log.details || "").toLowerCase();
  if (details.includes("kịch bản") || details.includes("bố cục")) return "Kịch bản";
  if (["audio", "render", "project", "prj thô"].some(x => details.includes(x))) return "Dựng video";
  if (details.includes("chuyển động")) return "Chuyển động";
  if (details.includes("thumbnail") || details.includes("đã đăng")) return "Quản lý kênh";
  if (details.includes("gán thủ công")) return "Gán thủ công";
  return "Báo cáo";
}
function extractUrl(raw?: string) {
  const match = String(raw || "").match(/https?:\/\/[^\s]+/);
  return match ? match[0].replace(/[\])},;.]+$/, "") : null;
}
function getTaskUrl(log: KpiLog) {
  const task = log.task;
  if (!task) return null;
  const job = getJob(log);
  const raw = job === "Kịch bản" ? (task.scriptLink || task.storyboardLink || task.videoLink)
    : job === "Dựng video" ? (task.videoLink || task.roughProjectLink || task.audioLink)
    : job === "Chuyển động" ? (task.animationLink || task.videoLink)
    : job === "Quản lý kênh" ? (task.publishLink || task.thumbnailLink)
    : (task.publishLink || task.videoLink || task.scriptLink || task.thumbnailLink || task.audioLink);
  return extractUrl(raw);
}
function logMinutes(log: KpiLog) {
  const base = Math.max(0, Number(log.task?.duration) || 0);
  const extra = getJob(log) === "Dựng video" ? Math.max(0, Number(log.task?.editExtraDuration) || 0) : 0;
  return { base, extra, total: base + extra };
}
function dateLabel(raw: string) {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" });
}

export default function MobileKpiPage() {
  const { data: session, status } = useSession();
  const currentUser = session?.user as { id?: string; fullName?: string } | undefined;
  const [initial] = useState(initialPeriod);
  const [year, setYear] = useState(initial.year);
  const [month, setMonth] = useState(initial.month);
  const [week, setWeek] = useState(initial.week);
  const [data, setData] = useState<KpiData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [activeTab, setActiveTab] = useState<"targets" | "submissions">("targets");
  const weeks = useMemo(() => getWeeks(year, month), [year, month]);
  const userId = currentUser?.id;

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    const load = async () => {
      setLoading(true); setError(""); setData(null);
      try {
        const params = new URLSearchParams({ year: String(year), month: String(month), week: String(week) });
        const response = await fetch(`/api/kpi/${encodeURIComponent(userId)}?${params}`, { cache: "no-store", signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Không thể tải dữ liệu KPI.");
        if (!controller.signal.aborted) setData(result);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Lỗi kết nối máy chủ.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [userId, year, month, week, revision]);

  const changeMonth = useCallback((direction: number) => {
    const next = new Date(year, month - 1 + direction, 1, 12);
    setYear(next.getFullYear()); setMonth(next.getMonth() + 1); setWeek(1);
  }, [year, month]);

  const targets = Array.isArray(data?.targetDetails) ? data.targetDetails : [];
  const submissions = Array.isArray(data?.logs) ? data.logs.filter(log => log.isCounted) : [];
  const percent = Math.max(0, Number(data?.percent) || 0);
  const actual = Number(data?.actualValue) || 0;
  const target = Number(data?.targetValue) || 0;
  const actualMinutes = Number(data?.totalActualMinutes) || 0;
  const targetMinutes = Number(data?.totalTargetMinutes) || 0;
  const hasAssigned = targets.length > 0 || target > 0;

  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-6 pt-5 text-slate-800">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-rose-600">Sano WS · Mobile</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight">Đánh giá KPI</h1>
          <p className="mt-1 text-xs text-slate-500">Chỉ tiêu và sản phẩm đã nộp của bạn</p>
        </div>
        <button type="button" onClick={() => setRevision(v => v + 1)} disabled={loading || !userId} aria-label="Làm mới KPI" title="Làm mới" className="rounded-xl border border-slate-200 bg-white p-3 text-slate-600 shadow-sm disabled:opacity-40"><RefreshCw size={19} className={loading ? "animate-spin" : ""} /></button>
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm" aria-label="Chọn kỳ KPI">
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={() => changeMonth(-1)} aria-label="Tháng trước" className="rounded-xl bg-slate-100 p-2.5"><ChevronLeft size={18} /></button>
          <div className="flex items-center gap-2 text-sm font-extrabold"><CalendarDays size={16} className="text-rose-600"/> Tháng {month}/{year}</div>
          <button type="button" onClick={() => changeMonth(1)} aria-label="Tháng sau" className="rounded-xl bg-slate-100 p-2.5"><ChevronRight size={18}/></button>
        </div>
        <label htmlFor="mobile-kpi-week" className="mt-3 block text-xs font-bold text-slate-500">Chọn tuần xem KPI</label>
        <select id="mobile-kpi-week" value={week} onChange={e => setWeek(Number(e.target.value))} className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-semibold outline-none focus:border-rose-500">
          {weeks.map(w => <option key={w.number} value={w.number}>{w.label}</option>)}
        </select>
      </section>

      {status === "loading" || (status === "authenticated" && loading) ? (
        <div className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-2xl bg-white text-slate-500"><Loader2 className="animate-spin text-rose-600" size={25}/><span className="text-sm">Đang tải KPI...</span></div>
      ) : status === "unauthenticated" ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-800">Bạn cần đăng nhập để xem KPI.</div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5"><p className="text-sm font-semibold text-rose-700">{error}</p><button type="button" onClick={() => setRevision(v => v + 1)} className="mt-3 text-sm font-bold text-rose-700 underline">Thử lại</button></div>
      ) : !data ? (
        <div className="rounded-2xl bg-white p-6 text-center text-sm text-slate-500">Chưa có dữ liệu KPI.</div>
      ) : (
        <>
          <section className="overflow-hidden rounded-2xl bg-slate-900 p-5 text-white shadow-sm">
            <div className="flex items-center justify-between gap-2"><p className="text-sm font-bold">{data.fullName || "KPI cá nhân"}</p><span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold">Tuần {week}</span></div>
            <p className="mt-1 text-xs text-slate-300">{data.teamName || "Nhân sự"}</p>
            <div className="mt-5 flex items-end justify-between"><div><p className="text-xs text-slate-300">Tiến độ hoàn thành</p><p className="mt-1 text-4xl font-black tabular-nums">{fmt(percent)}<span className="ml-1 text-xl">%</span></p></div><Activity size={32} className="text-rose-400"/></div>
            <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-valuenow={Math.min(percent, 100)} aria-valuemin={0} aria-valuemax={100}><div className={`h-full rounded-full ${percent >= 100 ? "bg-emerald-400" : "bg-rose-400"}`} style={{ width: `${Math.min(percent, 100)}%` }}/></div>
            {!hasAssigned && <p className="mt-3 text-xs text-amber-200">Tuần này chưa được giao chỉ tiêu.</p>}
            {hasAssigned && targetMinutes === 0 && <p className="mt-3 text-xs text-slate-300">Chỉ tiêu thời lượng bằng 0 hoặc chưa có thời lượng mục tiêu; tiến độ lấy theo API.</p>}
          </section>

          <section className="grid grid-cols-2 gap-3" aria-label="Các chỉ số KPI">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center gap-2 text-xs font-semibold text-slate-500"><FileCheck2 size={16} className="text-blue-600"/> Sản phẩm</div><p className="mt-2 text-2xl font-black tabular-nums">{fmt(actual)} <span className="text-sm font-semibold text-slate-400">/ {fmt(target)}</span></p><p className="mt-1 text-[11px] text-slate-400">Đã nộp / chỉ tiêu</p></div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center gap-2 text-xs font-semibold text-slate-500"><Clock3 size={16} className="text-emerald-600"/> Phút thực tế</div><p className="mt-2 text-2xl font-black tabular-nums">{fmt(actualMinutes)}</p><p className="mt-1 text-[11px] text-slate-400">Mục tiêu: {fmt(targetMinutes)} phút</p></div>
          </section>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="grid grid-cols-2 border-b border-slate-100 p-2">
              <button type="button" onClick={() => setActiveTab("targets")} className={`rounded-xl px-2 py-3 text-sm font-bold ${activeTab === "targets" ? "bg-rose-50 text-rose-700" : "text-slate-500"}`}><Target size={15} className="mr-1 inline"/> Chỉ tiêu chi tiết</button>
              <button type="button" onClick={() => setActiveTab("submissions")} className={`rounded-xl px-2 py-3 text-sm font-bold ${activeTab === "submissions" ? "bg-rose-50 text-rose-700" : "text-slate-500"}`}><CheckCircle2 size={15} className="mr-1 inline"/> Đã nộp ({submissions.length})</button>
            </div>

            {activeTab === "targets" ? (
              <div className="space-y-3 p-3">
                {targets.length === 0 ? <p className="py-8 text-center text-sm text-slate-500">Chưa có chỉ tiêu chi tiết trong tuần.</p> : targets.map((item, i) => {
                  const actualCount = Number(item.actualCount) || 0;
                  const targetCount = Number(item.targetCount) || 0;
                  const achievedMinutes = Number(item.actualMinutes) || 0;
                  const goalMinutes = targetCount * (Number(item.duration) || 0);
                  const progress = goalMinutes > 0 ? Math.round(achievedMinutes / goalMinutes * 100) : 0;
                  return <article key={`${item.channelId || item.channelName || "default"}-${item.jobCategory || item.job || ""}-${item.duration}-${item.isRework}-${i}`} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                    <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="flex items-center gap-1.5 text-sm font-extrabold"><Tv size={14} className="shrink-0 text-slate-400"/>{item.channelName || "Kênh chung"}</p><div className="mt-1.5 flex flex-wrap gap-1.5"><span className="rounded-md bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-700">{JOB_LABELS[item.jobCategory || item.job || ""] || "Chung"}</span><span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${item.isRework ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-700"}`}>{item.isRework ? "Bài sửa" : "Bài mới"}</span></div></div><div className="shrink-0 text-right"><p className="text-base font-black">{fmt(actualCount)} <span className="text-xs text-slate-400">/ {fmt(targetCount)} bài</span></p><p className="mt-1 text-[11px] text-slate-500">{fmt(achievedMinutes)} / {fmt(goalMinutes)} phút</p></div></div>
                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-200"><div className={`h-full rounded-full ${progress >= 100 ? "bg-emerald-500" : "bg-blue-500"}`} style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}/></div><p className="mt-1.5 text-[11px] text-slate-500">{fmt(item.duration)} phút/bài · {goalMinutes > 0 ? `${fmt(progress)}% thời lượng` : "Chỉ tiêu thời lượng 0 phút"}</p>
                  </article>;
                })}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {submissions.length === 0 ? <p className="px-4 py-10 text-center text-sm text-slate-500">Chưa có sản phẩm hợp lệ trong tuần.</p> : submissions.map(log => {
                  const duration = logMinutes(log);
                  const url = getTaskUrl(log);
                  return <article key={log.id} className="p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0 flex-1">{url ? <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-start gap-1 text-sm font-bold text-blue-700"><span className="break-words">{log.task?.title || "Task không xác định"}</span><ExternalLink size={13} className="mt-0.5 shrink-0"/></a> : <p className="text-sm font-bold">{log.task?.title || "Task không xác định"}</p>}<p className="mt-1 text-xs text-slate-500">{log.task?.channel?.name || "Chưa gắn kênh"}</p></div><span className="shrink-0 text-[11px] text-slate-400">{dateLabel(log.createdAt)}</span></div><div className="mt-2 flex flex-wrap items-center gap-1.5"><span className="rounded-md bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700">{getJob(log)}</span>{log.task?.isRework && <span className="rounded-md bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-600">Sửa lại</span>}<span className="ml-auto text-xs font-bold text-emerald-700">{fmt(duration.total)} phút</span></div>{duration.extra > 0 && <p className="mt-1 text-right text-[11px] text-slate-500">{fmt(duration.base)} phút mới + {fmt(duration.extra)} phút nối bài cũ</p>}</article>;
                })}
              </div>
            )}
          </section>
          <p className="pb-2 text-center text-[11px] leading-relaxed text-slate-400">Số liệu và phân bổ chỉ tiêu lấy trực tiếp từ API KPI. Trang này chỉ có quyền xem.</p>
        </>
      )}
    </main>
  );
}
