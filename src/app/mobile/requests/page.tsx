"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ChevronLeft, ChevronRight, ClipboardList, Clock3,
  FilePlus2, FileText, Loader2, Plus, RefreshCw, Search,
  ShieldCheck, SlidersHorizontal, Users, X,
} from "lucide-react";
import RequestDetailModal from "@/app/(dashboard)/requests/RequestDetailModal";
import CreateRequestModal from "@/app/(dashboard)/requests/CreateRequestModal";


type RequestTab = "MY_REQUESTS" | "NEED_APPROVAL" | "ALL_REQUESTS";

type RequestRecord = {
  id: string;
  type: string;
  status: string;
  createdAt: string;
  requesterId?: string;
  requester?: { fullName?: string } | null;
  team?: { name?: string } | null;
  contentData?: Record<string, any> | string | null;
  reason?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  targetDate?: string | null;
  amount?: number | null;
};

const REQUEST_TYPES_CONFIG = [
  { id: "NGHI_PHEP", label: "Xin nghỉ phép", category: "HR", allowedRoles: ["ALL"] },
  { id: "DI_MUON_VE_SOM", label: "Đi muộn / Về sớm", category: "HR", allowedRoles: ["ALL"] },
  { id: "LAM_REMOTE", label: "Xin làm Remote", category: "HR", allowedRoles: ["ALL"] },
  { id: "MUA_SAM", label: "Đề xuất mua sắm", category: "ADMIN", allowedRoles: ["ADMIN", "BAN_GIAM_DOC", "LEADER", "CHANNEL_MANAGER"] },
  { id: "TAM_UNG", label: "Xin tạm ứng", category: "ADMIN", allowedRoles: ["ADMIN", "BAN_GIAM_DOC", "LEADER", "CHANNEL_MANAGER"] },
  { id: "THANH_TOAN", label: "Đề nghị thanh toán", category: "ADMIN", allowedRoles: ["ADMIN", "BAN_GIAM_DOC", "CHANNEL_MANAGER"] },
  { id: "THUONG", label: "Đề xuất thưởng nóng", category: "ADMIN", allowedRoles: ["ADMIN", "BAN_GIAM_DOC", "LEADER"] },
] as const;

const typeLabels: Record<string, string> = {
  ...Object.fromEntries(REQUEST_TYPES_CONFIG.map(t => [t.id, t.label])),
  NGHI_CHE_DO: "Xin nghỉ chế độ", CHAY_ADS: "Ngân sách chạy Ads",
};

const statusStyles: Record<string, { label: string; className: string }> = {
  PENDING_1: { label: "Chờ duyệt cấp 1", className: "bg-amber-50 text-amber-700 border-amber-200" },
  PENDING_2: { label: "Chờ duyệt cấp 2", className: "bg-blue-50 text-blue-700 border-blue-200" },
  APPROVED: { label: "Đã duyệt", className: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  REJECTED: { label: "Bị từ chối", className: "bg-rose-50 text-rose-700 border-rose-200" },
  CANCELLED: { label: "Đã hủy", className: "bg-slate-100 text-slate-600 border-slate-200" },
};

const formatDate = (value?: string | null) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("vi-VN");
};

const getContent = (item: RequestRecord): Record<string, any> => {
  if (typeof item.contentData === "string") {
    try { return JSON.parse(item.contentData) || {}; } catch { return {}; }
  }
  return item.contentData && typeof item.contentData === "object" ? item.contentData : {};
};

const getRequestSummary = (item: RequestRecord) => {
  const data = getContent(item);
  const reason = item.reason || data.reason;
  const itemName = data.itemName;
  if (itemName) return String(itemName);
  if (reason) return String(reason);
  if (item.type === "NGHI_PHEP" && (item.startDate || data.startDate)) {
    return `Từ ${formatDate(item.startDate || data.startDate)} đến ${formatDate(item.endDate || data.endDate)}`;
  }
  if (item.targetDate || data.date) return `Ngày áp dụng: ${formatDate(item.targetDate || data.date)}`;
  return "Nhấn để xem chi tiết đề xuất";
};

function MobileRequestsContent() {
  const { data: session, status: sessionStatus } = useSession();
  const currentUser = session?.user as any;
  const userRole = String(currentUser?.role || "CONTENT");
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const requestId = searchParams.get("id");

  const isTeamLeader = Boolean(currentUser?.isTeamLeader) || userRole === "LEADER";
  const permissions = (currentUser?.permissions || []) as string[];
  const canViewAll = permissions.includes("DEPARTMENT_LEADER") || permissions.includes("MENU_TEAMS") ||
    ["ADMIN", "BAN_GIAM_DOC", "HR"].includes(userRole) || isTeamLeader;
  const canApprove = permissions.includes("ACTION_APPROVE_REQUEST") || permissions.includes("DEPARTMENT_LEADER") ||
    ["ADMIN", "BAN_GIAM_DOC", "LEADER", "CHANNEL_MANAGER", "HR"].includes(userRole);

  const allowedTypes = useMemo(
    () => REQUEST_TYPES_CONFIG.filter(t => t.allowedRoles.some(role => role === "ALL" || role === userRole)),
    [userRole],
  );

  const [tab, setTab] = useState<RequestTab>("MY_REQUESTS");
  const [rows, setRows] = useState<RequestRecord[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filterType, setFilterType] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [teams, setTeams] = useState<any[]>([]);
  const [isCreating, setIsCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const sequenceRef = useRef(0);

  useEffect(() => {
    const urlTab = searchParams.get("tab");
    if (urlTab === "MY_REQUESTS" || (urlTab === "NEED_APPROVAL" && canApprove) || (urlTab === "ALL_REQUESTS" && canViewAll)) {
      setTab(urlTab);
    }
  }, [searchParams, canApprove, canViewAll]);

  useEffect(() => {
    const timer = window.setTimeout(() => { setDebouncedSearch(search); setPage(1); }, 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => { setPage(1); }, [tab, filterType, filterStatus]);

  useEffect(() => {
    if (!currentUser?.id) return;
    const controller = new AbortController();
    fetch("/api/teams", { signal: controller.signal, cache: "no-store" })
      .then(r => r.ok ? r.json() : [])
      .then(data => { if (Array.isArray(data)) setTeams(data); })
      .catch(() => {});
    return () => controller.abort();
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser?.id) return;
    const controller = new AbortController();
    const seq = ++sequenceRef.current;
    const params = new URLSearchParams({
      tab, page: String(page), limit: "10", search: debouncedSearch,
      type: filterType, status: filterStatus,
    });
    setLoading(true);
    setLoadError("");
    fetch(`/api/requests?${params}`, { signal: controller.signal, cache: "no-store" })
      .then(async r => {
        const json = await r.json();
        if (!r.ok) throw new Error(json.error || "Không tải được danh sách đơn từ");
        return json;
      })
      .then(data => {
        if (seq !== sequenceRef.current) return;
        setRows(Array.isArray(data.requests) ? data.requests : []);
        setTotalPages(Math.max(1, Number(data.totalPages) || 1));
        setTotalCount(Number(data.totalCount) || 0);
      })
      .catch(err => { if (!controller.signal.aborted && seq === sequenceRef.current) setLoadError(err.message || "Lỗi kết nối"); })
      .finally(() => { if (!controller.signal.aborted && seq === sequenceRef.current) setLoading(false); });
    return () => controller.abort();
  }, [currentUser?.id, tab, page, debouncedSearch, filterType, filterStatus, refreshKey]);

  const refresh = useCallback(() => setRefreshKey(k => k + 1), []);
  const openRequest = (id: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("id", id);
    params.set("tab", tab);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };
  const closeRequest = () => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("id");
    const suffix = params.toString();
    router.replace(`${pathname}${suffix ? `?${suffix}` : ""}`, { scroll: false });
  };
  const chooseTab = (nextTab: RequestTab) => {
    setTab(nextTab);
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", nextTab);
    params.delete("id");
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  if (sessionStatus === "loading") return <div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-red-600" /></div>;
  if (!currentUser) return <div className="p-5 text-center text-sm text-slate-600">Vui lòng đăng nhập để xem đơn từ.</div>;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-8 pt-5 text-slate-800">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-red-600">Sano WS · Mobile</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight">Đơn từ & Đề xuất</h1>
          <p className="mt-1 text-sm text-slate-500">Gửi đơn, theo dõi và xử lý phê duyệt</p>
        </div>
        <button type="button" onClick={refresh} aria-label="Tải lại" className="mt-1 rounded-xl border border-slate-200 bg-white p-3 text-slate-600 shadow-sm active:scale-95">
          <RefreshCw size={19} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      <button type="button" onClick={() => setIsCreating(true)} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-red-600 px-4 py-3.5 text-sm font-bold text-white shadow-sm shadow-red-200 active:bg-red-700">
        <Plus size={19} /> Tạo đề xuất mới
      </button>

      <div className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 p-1.5">
        <button type="button" onClick={() => chooseTab("MY_REQUESTS")} className={`rounded-xl px-2 py-2.5 text-xs font-bold ${tab === "MY_REQUESTS" ? "bg-white text-red-600 shadow-sm" : "text-slate-500"}`}>
          <span className="inline-flex items-center gap-1.5"><FileText size={15} /> Đơn của tôi</span>
        </button>
        {canApprove ? (
          <button type="button" onClick={() => chooseTab("NEED_APPROVAL")} className={`rounded-xl px-2 py-2.5 text-xs font-bold ${tab === "NEED_APPROVAL" ? "bg-white text-red-600 shadow-sm" : "text-slate-500"}`}>
            <span className="inline-flex items-center gap-1.5"><ShieldCheck size={15} /> Cần tôi duyệt</span>
          </button>
        ) : (
          <div className="flex items-center justify-center gap-1 text-xs text-slate-400"><ClipboardList size={15} /> Theo dõi đơn</div>
        )}
      </div>
      {canViewAll && (
        <button type="button" onClick={() => chooseTab("ALL_REQUESTS")} className={`flex w-full items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-semibold ${tab === "ALL_REQUESTS" ? "border-red-200 bg-red-50 text-red-700" : "border-slate-200 bg-white text-slate-600"}`}>
          <Users size={15} /> {tab === "ALL_REQUESTS" ? "Đang xem tất cả đơn" : "Xem tất cả đơn (quản lý)"}
        </button>
      )}

      <div className="space-y-2">
        <div className="flex gap-2">
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
            <Search size={18} className="shrink-0 text-slate-400" />
            <input className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400" value={search} onChange={e => setSearch(e.target.value)} placeholder="Tìm mã đơn hoặc người tạo..." />
            {search && <button type="button" onClick={() => setSearch("")} aria-label="Xóa tìm kiếm"><X size={15} className="text-slate-400" /></button>}
          </label>
          <button type="button" onClick={() => setFiltersOpen(v => !v)} aria-label="Bộ lọc" className={`rounded-xl border p-3 ${filtersOpen || filterStatus || filterType ? "border-red-200 bg-red-50 text-red-600" : "border-slate-200 bg-white text-slate-600"}`}>
            <SlidersHorizontal size={18} />
          </button>
        </div>
        {filtersOpen && (
          <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-semibold text-slate-500">Loại đơn
              <select value={filterType} onChange={e => setFilterType(e.target.value)} className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm text-slate-800">
                <option value="">Tất cả loại đơn</option>
                {Object.entries(typeLabels).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-500">Trạng thái
              <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)} className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm text-slate-800">
                <option value="">Tất cả trạng thái</option>
                {Object.entries(statusStyles).map(([value,v]) => <option key={value} value={value}>{v.label}</option>)}
              </select>
            </label>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between px-1 text-xs font-medium text-slate-500">
        <span>{loading ? "Đang tải đơn..." : `${totalCount} đề xuất`}</span>
        <span>Trang {page}/{totalPages}</span>
      </div>

      {loadError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-center text-sm text-rose-700">
          <p>{loadError}</p>
          <button onClick={refresh} className="mt-3 rounded-lg bg-white px-4 py-2 font-bold">Thử lại</button>
        </div>
      ) : loading ? (
        <div className="flex justify-center py-14"><Loader2 className="h-7 w-7 animate-spin text-red-600" /></div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center">
          <FilePlus2 className="mx-auto mb-3 text-slate-300" size={34} />
          <p className="font-bold text-slate-700">Chưa có đề xuất phù hợp</p>
          <p className="mt-1 text-sm text-slate-500">Thử thay đổi bộ lọc hoặc tạo đơn mới.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map(item => {
            const status = statusStyles[item.status] || { label: item.status, className: "bg-slate-50 text-slate-600 border-slate-200" };
            return (
              <button key={item.id} type="button" onClick={() => openRequest(item.id)} className="block w-full rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition active:scale-[0.99]">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-400">#{item.id.slice(0, 8).toUpperCase()}</span>
                  <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${status.className}`}>{status.label}</span>
                </div>
                <h2 className="mt-2 text-[15px] font-extrabold text-slate-900">{typeLabels[item.type] || item.type}</h2>
                <p className="mt-1 line-clamp-2 text-sm text-slate-600">{getRequestSummary(item)}</p>
                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500">
                  <span className="flex min-w-0 items-center gap-1.5 truncate"><Clock3 size={14} /> {formatDate(item.createdAt)}</span>
                  <span className="max-w-[45%] truncate text-right">{item.requester?.fullName || item.team?.name || "Chi tiết"}</span>
                  <ChevronRight size={17} className="shrink-0 text-slate-400" />
                </div>
              </button>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-4 pt-1">
          <button type="button" disabled={loading || page <= 1} onClick={() => setPage(p => p - 1)} className="rounded-xl border border-slate-200 bg-white p-3 disabled:opacity-40" aria-label="Trang trước"><ChevronLeft size={19} /></button>
          <span className="text-sm font-bold">{page} / {totalPages}</span>
          <button type="button" disabled={loading || page >= totalPages} onClick={() => setPage(p => p + 1)} className="rounded-xl border border-slate-200 bg-white p-3 disabled:opacity-40" aria-label="Trang tiếp"><ChevronRight size={19} /></button>
        </div>
      )}

      <CreateRequestModal
        isOpen={isCreating}
        onClose={() => setIsCreating(false)}
        allowedTypes={allowedTypes as any[]}
        teams={teams}
        onRefresh={() => { setPage(1); chooseTab("MY_REQUESTS"); refresh(); }}
      />
      <RequestDetailModal
        isOpen={Boolean(requestId)}
        onClose={closeRequest}
        requestId={requestId}
        currentUserId={currentUser.id}
        userRole={userRole}
        currentUser={currentUser}
        onRefresh={refresh}
      />
    </div>
  );
}

export default function MobileRequestsPage() {
  return (
    <Suspense fallback={<div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-red-600" /></div>}>
      <MobileRequestsContent />
    </Suspense>
  );
}
