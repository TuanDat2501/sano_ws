"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import {
  Activity, ArrowRight, ChartNoAxesColumnIncreasing, CheckCircle2,
  ChevronRight, ClipboardList, Clock3, FileText, Loader2,
  RefreshCw, Target, TrendingUp, Trophy, Video, AlertCircle,
  CalendarDays, Sparkles,
} from "lucide-react";

type KpiTargetDetail = {
  channelId?: string;
  channelName?: string;
  jobCategory?: string;
  duration?: number;
  targetCount?: number;
  actualCount?: number;
};
type PendingTask = { id: string; title?: string; createdAt?: string; channel?: { name?: string } };
type RecentLog = { id: string; createdAt?: string; task?: { id?: string; title?: string } };
type ChartPoint = { date: string; done: number };
type DashboardData = {
  stats?: {
    kpiPercent?: number;
    actualThisWeek?: number;
    targetThisWeek?: number;
    targetDetails?: KpiTargetDetail[];
    pendingTasks?: PendingTask[];
    lifetimeLogs?: number;
    choKichBan?: number;
    duyetKichBan?: number;
    dangDung?: number;
    choDang?: number;
    hoanThanh?: number;
  };
  chartData?: ChartPoint[];
  recentLogs?: RecentLog[];
  kpis?: Array<{ id: string; user?: { fullName?: string; role?: string }; targetValue?: number }>;
};

const fmtNumber = (value: unknown) => Number(value || 0).toLocaleString("vi-VN");
const clampPercent = (value: number) => Math.max(0, Math.min(100, value));
const getJobLabel = (job?: string) => ({ CONTENT: "Kịch bản", EDIT: "Dựng video", ANIMATION: "Chuyển động", PUBLISH: "Đăng tải" } as Record<string, string>)[String(job || "").toUpperCase()] || "Sản phẩm";

function StatCard({ label, value, icon: Icon, color = "text-blue-600", bg = "bg-blue-50" }: {
  label: string; value: string | number; icon: typeof Target; color?: string; bg?: string;
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
      <span className={`mb-3 flex h-9 w-9 items-center justify-center rounded-xl ${bg} ${color}`}><Icon size={18} /></span>
      <p className="text-2xl font-black leading-none tracking-tight text-slate-900">{value}</p>
      <p className="mt-2 text-[11px] font-semibold leading-4 text-slate-500">{label}</p>
    </div>
  );
}

function Shortcuts({ permissions }: { permissions: string[] }) {
  const items = [
    { href: "/mobile/tasks", title: "Công việc", desc: "Xem & dán link", icon: ClipboardList, permission: "MENU_TASKS", className: "bg-blue-50 text-blue-600" },
    { href: "/mobile/requests", title: "Đơn từ", desc: "Gửi & theo dõi", icon: FileText, permission: "MENU_REQUESTS", className: "bg-amber-50 text-amber-600" },
    { href: "/mobile/kpi", title: "KPI", desc: "Xem đánh giá", icon: ChartNoAxesColumnIncreasing, permission: "MENU_KPI", className: "bg-emerald-50 text-emerald-600" },
  ].filter(item => permissions.includes(item.permission));
  if (!items.length) return null;
  return (
    <section aria-label="Truy cập nhanh" className="space-y-3">
      <h2 className="text-sm font-extrabold text-slate-800">Truy cập nhanh</h2>
      <div className="grid grid-cols-3 gap-2">
        {items.map(({ href, title, desc, icon: Icon, className }) => (
          <Link key={href} href={href} className="flex min-w-0 flex-col items-center gap-2 rounded-2xl border border-slate-200 bg-white px-2 py-4 text-center shadow-sm transition-colors active:bg-slate-50">
            <span className={`flex h-11 w-11 items-center justify-center rounded-2xl ${className}`}><Icon size={21}/></span>
            <span className="text-xs font-bold text-slate-800">{title}</span>
            <span className="text-[10px] leading-3 text-slate-500">{desc}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function SevenDayChart({ chartData = [] }: { chartData?: ChartPoint[] }) {
  // Dữ liệu 7 ngày giống Dashboard PC: ngày thiếu log được hiển thị là 0.
  const points = useMemo(() => Array.from({ length: 7 }, (_, index) => {
    const todayVietnam = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const d = new Date(Date.UTC(todayVietnam.getUTCFullYear(), todayVietnam.getUTCMonth(), todayVietnam.getUTCDate() - (6 - index)));
    const label = `${String(d.getUTCDate()).padStart(2, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    return { date: label, done: Number(chartData.find(row => String(row.date).replace("/", "-") === label)?.done || 0) };
  }), [chartData]);
  const maxValue = Math.max(1, ...points.map(point => point.done));
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-5 flex items-center gap-2"><Activity size={17} className="text-blue-600"/><h2 className="text-sm font-extrabold text-slate-800">Năng suất 7 ngày qua</h2></div>
      <div className="grid h-36 grid-cols-7 items-end gap-2" role="img" aria-label={`Số báo cáo 7 ngày: ${points.map(p => `${p.date}: ${p.done}`).join(", ")}`}>
        {points.map(point => (
          <div key={point.date} className="flex h-full min-w-0 flex-col items-center justify-end gap-1.5">
            <span className="text-[10px] font-bold text-slate-600">{point.done}</span>
            <div className="flex h-[100px] w-full items-end rounded-md bg-slate-50 px-1">
              <div className="w-full rounded-t-md bg-blue-500" style={{ height: `${point.done ? Math.max(6, point.done / maxValue * 100) : 0}%` }}/>
            </div>
            <span className="text-[9px] font-medium text-slate-500">{point.date}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function EmployeeHome({ data, permissions }: { data: DashboardData; permissions: string[] }) {
  const stats = data.stats || {};
  const percent = Math.max(0, Number(stats.kpiPercent) || 0);
  const pending = Array.isArray(stats.pendingTasks) ? stats.pendingTasks : [];
  const targetDetails = Array.isArray(stats.targetDetails) ? stats.targetDetails : [];
  const logs = Array.isArray(data.recentLogs) ? data.recentLogs : [];
  const hasAssignedTarget = targetDetails.length > 0 || Number(stats.targetThisWeek) > 0;
  return (
    <div className="space-y-4">
      <section className="relative overflow-hidden rounded-3xl bg-slate-900 p-5 text-white shadow-sm">
        <div className="absolute -right-10 -top-12 h-40 w-40 rounded-full bg-blue-500/10" aria-hidden="true"/>
        <div className="relative flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-300"><Target size={15}/> Mục tiêu tuần này</div>
            <p className="mt-3 text-3xl font-black tracking-tight">{fmtNumber(stats.actualThisWeek)}<span className="ml-1 text-xl font-medium text-slate-400">/ {fmtNumber(stats.targetThisWeek)} bài</span></p>
            <p className="mt-1 text-xs text-slate-300">{hasAssignedTarget ? "Tiến độ theo KPI được giao" : "Chưa có chỉ tiêu được giao"}</p>
          </div>
          <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
            <svg width="96" height="96" viewBox="0 0 96 96" className="-rotate-90" aria-hidden="true">
              <circle cx="48" cy="48" r="39" fill="none" stroke="#334155" strokeWidth="9"/>
              <circle cx="48" cy="48" r="39" fill="none" stroke={percent >= 100 ? "#34d399" : "#60a5fa"} strokeWidth="9" strokeLinecap="round" strokeDasharray={2 * Math.PI * 39} strokeDashoffset={(2 * Math.PI * 39) * (1 - clampPercent(percent) / 100)}/>
            </svg>
            <span className="absolute text-xl font-black">{percent}%</span>
          </div>
        </div>
        {permissions.includes("MENU_KPI") && (
          <Link href="/mobile/kpi" className="relative mt-4 flex items-center justify-between border-t border-white/10 pt-3 text-xs font-bold text-blue-200">
            Xem đánh giá KPI chi tiết <ArrowRight size={16}/>
          </Link>
        )}
      </section>
      {targetDetails.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="mb-3 text-sm font-extrabold text-slate-800">Chỉ tiêu theo kênh</h2>
          <div className="space-y-3">
            {targetDetails.slice(0, 4).map((item, index) => (
              <div key={`${item.channelId || item.channelName || "general"}-${item.jobCategory || ""}-${item.duration || 0}-${index}`} className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3 last:border-0 last:pb-0">
                <div className="min-w-0"><p className="truncate text-xs font-bold text-slate-800">{item.channelName || "Kênh chung"}</p><p className="mt-1 text-[10px] text-slate-500">{getJobLabel(item.jobCategory)} · {fmtNumber(item.duration)} phút/bài</p></div>
                <span className="shrink-0 text-xs font-extrabold text-slate-800">{fmtNumber(item.actualCount)} / {fmtNumber(item.targetCount)}</span>
              </div>
            ))}
          </div>
          {targetDetails.length > 4 && permissions.includes("MENU_KPI") && <Link href="/mobile/kpi" className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-blue-600">Xem tất cả <ChevronRight size={15}/></Link>}
        </section>
      )}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-800"><Clock3 size={17} className="text-amber-500"/> Chờ dán link báo cáo</h2><span className="rounded-full bg-amber-50 px-2 py-1 text-[11px] font-black text-amber-700">{pending.length}</span></div>
        {pending.length === 0 ? <p className="rounded-xl bg-slate-50 p-4 text-center text-xs text-slate-500">Không có Task nào đang chờ dán link.</p> :
          <div className="space-y-2">{pending.slice(0, 4).map(task => (
            <div key={task.id} className="flex items-center gap-3 rounded-xl bg-slate-50 p-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-amber-600"><Video size={17}/></span>
              <div className="min-w-0 flex-1"><p className="line-clamp-2 text-xs font-bold text-slate-800">{task.title || "Công việc"}</p><p className="mt-1 text-[10px] text-slate-500">{task.createdAt ? `Giao ngày ${new Date(task.createdAt).toLocaleDateString("vi-VN")}` : "Chưa có ngày giao"}</p></div>
              {permissions.includes("MENU_TASKS") && <Link href={`/mobile/tasks?taskId=${encodeURIComponent(task.id)}`} className="flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-2 text-[11px] font-bold text-white">Dán link <ChevronRight size={13}/></Link>}
            </div>
          ))}</div>
        }
        {pending.length > 4 && permissions.includes("MENU_TASKS") && <Link href="/mobile/tasks" className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-blue-600">Xem thêm Task <ArrowRight size={15}/></Link>}
      </section>
      <div className="grid grid-cols-2 gap-3">
        <StatCard label="Sản phẩm đã xuất xưởng" value={fmtNumber(stats.lifetimeLogs)} icon={Trophy} color="text-amber-600" bg="bg-amber-50"/>
        <StatCard label="Task đang chờ báo cáo" value={fmtNumber(pending.length)} icon={ClipboardList} color="text-blue-600" bg="bg-blue-50"/>
      </div>
      <SevenDayChart chartData={data.chartData}/>
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-800"><CheckCircle2 size={17} className="text-emerald-600"/> Vừa hoàn thành</h2>
        {logs.length === 0 ? <p className="text-xs text-slate-500">Chưa có lịch sử báo cáo gần đây.</p> : logs.slice(0, 5).map(log => (
          <div key={log.id} className="flex items-start gap-2 border-b border-slate-100 py-2.5 last:border-0"><CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-500"/><div className="min-w-0"><p className="line-clamp-2 text-xs font-bold text-slate-800">{log.task?.title || "Công việc"}</p><p className="mt-1 text-[10px] text-slate-500">{log.createdAt ? new Date(log.createdAt).toLocaleString("vi-VN") : "Hoàn thành"}</p></div></div>
        ))}
      </section>
    </div>
  );
}

function ManagerHome({ data, permissions }: { data: DashboardData; permissions: string[] }) {
  const stats = data.stats || {};
  const rows = [
    { label: "Chờ kịch bản", value: stats.choKichBan, icon: FileText, color: "text-slate-600", bg: "bg-slate-100" },
    { label: "Duyệt kịch bản", value: stats.duyetKichBan, icon: AlertCircle, color: "text-orange-600", bg: "bg-orange-50" },
    { label: "Đang dựng", value: stats.dangDung, icon: Video, color: "text-blue-600", bg: "bg-blue-50" },
    { label: "Chờ đăng", value: stats.choDang, icon: Clock3, color: "text-amber-600", bg: "bg-amber-50" },
    { label: "Hoàn thành", value: stats.hoanThanh, icon: CheckCircle2, color: "text-emerald-600", bg: "bg-emerald-50" },
  ];
  return <div className="space-y-4">
    <section className="rounded-3xl bg-slate-900 p-5 text-white shadow-sm">
      <div className="flex items-center justify-between"><p className="flex items-center gap-2 text-xs font-semibold text-slate-300"><TrendingUp size={16}/> Hiệu suất KPI Team</p><Sparkles size={19} className="text-amber-300"/></div>
      <p className="mt-3 text-4xl font-black">{fmtNumber(stats.kpiPercent)}%</p>
      <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-emerald-400" style={{ width: `${clampPercent(Number(stats.kpiPercent) || 0)}%` }}/></div>
      <p className="mt-2 text-xs text-slate-300">Tiến độ KPI theo dữ liệu tổng quan</p>
      {permissions.includes("MENU_KPI") && <Link href="/mobile/kpi" className="mt-4 flex items-center justify-between border-t border-white/10 pt-3 text-xs font-bold text-blue-200">Xem KPI cá nhân <ArrowRight size={16}/></Link>}
    </section>
    <section className="space-y-3"><h2 className="text-sm font-extrabold text-slate-800">Tiến độ sản xuất</h2><div className="grid grid-cols-2 gap-3">{rows.map(item => <StatCard key={item.label} label={item.label} value={fmtNumber(item.value)} icon={item.icon} color={item.color} bg={item.bg}/>)}</div></section>
    <SevenDayChart chartData={data.chartData}/>
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-800"><Trophy size={17} className="text-amber-500"/> Nhân sự nổi bật</h2>
      {!data.kpis?.length ? <p className="text-xs text-slate-500">Chưa có dữ liệu KPI tuần này.</p> : data.kpis.slice(0, 5).map((kpi, i) => (
        <div key={kpi.id} className="flex items-center gap-3 border-b border-slate-100 py-2.5 last:border-0"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-50 text-xs font-extrabold text-amber-700">#{i + 1}</span><div className="min-w-0 flex-1"><p className="truncate text-xs font-bold text-slate-800">{kpi.user?.fullName || "Nhân sự"}</p><p className="text-[10px] text-slate-500">{kpi.user?.role || ""}</p></div><span className="text-xs font-extrabold text-slate-700">Target: {fmtNumber(kpi.targetValue)}</span></div>
      ))}
    </section>
  </div>;
}

export default function MobileHomePage() {
  const { data: session, status } = useSession();
  const user = session?.user as ({ id?: string; name?: string; fullName?: string; role?: string; permissions?: string[] } & Record<string, unknown>) | undefined;
  const role = user?.role || "CONTENT";
  const isManager = ["LEADER", "BAN_GIAM_DOC", "ADMIN", "HR", "KE_TOAN"].includes(role);
  const permissions = Array.isArray(user?.permissions) ? user.permissions : [];
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload(value => value + 1), []);

  useEffect(() => {
    if (status !== "authenticated") return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    fetch("/api/dashboard", { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        const json = await response.json();
        if (!response.ok) throw new Error(json?.error || "Không thể tải dữ liệu tổng quan");
        return json as DashboardData;
      })
      .then(json => { if (!controller.signal.aborted) setData(json); })
      .catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Lỗi kết nối máy chủ"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [status, user?.id, reload]);

  if (status === "loading" || (status === "authenticated" && loading && !data)) {
    return <div className="flex min-h-[55vh] flex-col items-center justify-center gap-3 text-slate-500"><Loader2 className="animate-spin text-blue-600" size={30}/><p className="text-sm font-semibold">Đang tải trang chủ...</p></div>;
  }
  if (status === "unauthenticated") {
    return <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700">Bạn cần đăng nhập để xem trang chủ. <Link href="/login" className="font-bold text-blue-600">Đăng nhập</Link></div>;
  }
  const firstName = String(user?.fullName || user?.name || "bạn").trim().split(/\s+/).at(-1);
  return (
    <div className="mx-auto max-w-3xl space-y-5 pb-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><p className="flex items-center gap-1.5 text-xs font-semibold text-slate-500"><CalendarDays size={14}/> {new Date().toLocaleDateString("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Ho_Chi_Minh" })}</p><h1 className="mt-2 text-2xl font-black tracking-tight text-slate-900">Xin chào, {firstName}! 👋</h1><p className="mt-1 text-xs text-slate-500">Tổng quan công việc tại Sano WorkSpace</p></div>
        <button type="button" onClick={refresh} aria-label="Làm mới trang chủ" disabled={loading} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-sm disabled:opacity-50"><RefreshCw size={18} className={loading ? "animate-spin" : ""}/></button>
      </div>
      <Shortcuts permissions={permissions}/>
      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error} <button onClick={refresh} className="ml-2 font-bold underline">Thử lại</button></div>}
      {data && (isManager ? <ManagerHome data={data} permissions={permissions}/> : <EmployeeHome data={data} permissions={permissions}/>)}
      {!data && !error && !loading && <p className="rounded-xl bg-white p-4 text-center text-sm text-slate-500">Chưa có dữ liệu tổng quan.</p>}
    </div>
  );
}
