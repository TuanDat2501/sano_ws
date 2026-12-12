"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import CreateTaskModal from "@/app/component/CreateTaskModal";
import {
  AlertCircle, ArrowLeft, Check, ChevronLeft, ChevronRight,
  ClipboardList, Clock3, ExternalLink, FileText, Film, Filter,
  Loader2, Plus, RefreshCw, Search, Send, ShieldAlert, Sparkles, Tv2, X,
} from "lucide-react";

type Task = {
  id: string;
  title?: string | null;
  status?: string | null;
  priority?: string | null;
  isClosed?: boolean;
  isReject?: boolean;
  isRework?: boolean;
  createdAt?: string;
  duration?: number | null;
  editExtraDuration?: number | null;
  channel?: { name?: string | null } | null;
  team?: { name?: string | null } | null;
  contentId?: string | null;
  editorId?: string | null;
  animatorId?: string | null;
  publisherId?: string | null;
  coContentUsers?: { id: string }[];
  coEditorUsers?: { id: string }[];
  coAnimatorUsers?: { id: string }[];
  [key: string]: any;
};

type LinkField = {
  key: string;
  title: string;
  group: "CONTENT" | "EDIT" | "ANIMATION" | "PUBLISH";
  countsForKpi: boolean;
};

// Giữ chính xác các field được API PATCH /api/tasks/[id] hỗ trợ.
const LINK_FIELDS: LinkField[] = [
  { key: "scriptLink", title: "Kịch bản (VN)", group: "CONTENT", countsForKpi: true },
  { key: "englishScriptLink", title: "Kịch bản (EN)", group: "CONTENT", countsForKpi: false },
  { key: "storyboardLink", title: "Bố cục / Storyboard", group: "CONTENT", countsForKpi: true },
  { key: "audioLink", title: "Audio", group: "EDIT", countsForKpi: true },
  { key: "roughProjectLink", title: "Project thô", group: "EDIT", countsForKpi: true },
  { key: "linkProject", title: "Project dựng chính", group: "EDIT", countsForKpi: true },
  { key: "videoLink", title: "Video Render", group: "EDIT", countsForKpi: true },
  { key: "animationLink", title: "Chuyển động", group: "ANIMATION", countsForKpi: true },
  { key: "thumbnailLink", title: "Thumbnail", group: "PUBLISH", countsForKpi: true },
  { key: "publishLink", title: "Video đã đăng (YT)", group: "PUBLISH", countsForKpi: true },
];

const GROUPS = [
  { key: "CONTENT", label: "Nội dung", icon: FileText, color: "text-amber-700 bg-amber-50" },
  { key: "EDIT", label: "Dựng video / Audio", icon: Film, color: "text-blue-700 bg-blue-50" },
  { key: "ANIMATION", label: "Chuyển động", icon: Sparkles, color: "text-violet-700 bg-violet-50" },
  { key: "PUBLISH", label: "Đăng tải", icon: Tv2, color: "text-rose-700 bg-rose-50" },
] as const;

// Chỉ dịch nhãn giao diện; giữ nguyên mã trạng thái trong API/DB.
const STATUS_LABEL: Record<string, string> = {
  TODO: "Chưa làm",
  BACKLOG: "Chưa lên kế hoạch",
  IN_PROGRESS: "Đang thực hiện",
  INPROGRESS: "Đang thực hiện",
  DOING: "Đang thực hiện",
  REVIEW: "Chờ duyệt",
  IN_REVIEW: "Chờ duyệt",
  DONE: "Hoàn thành",
  COMPLETED: "Hoàn thành",
  CONTENT_DOING: "Đang viết nội dung",
  CONTENT_REVIEW: "Chờ duyệt nội dung",
  EDIT_DOING: "Đang dựng video",
  EDIT_REVIEW: "Chờ duyệt video",
  ANIMATION_DOING: "Đang làm chuyển động",
  ANIMATION_REVIEW: "Chờ duyệt chuyển động",
  PUBLISH_DOING: "Đang đăng tải",
  PUBLISH_REVIEW: "Chờ duyệt đăng tải",
  PUBLISHING: "Đang đăng tải",
  REJECTED: "Yêu cầu sửa lại",
  CANCELLED: "Đã hủy",
  CANCELED: "Đã hủy",
};

function getStatusLabel(task: Task) {
  if (task.isClosed) return "Đã nghiệm thu";
  const status = String(task.status || "TODO").toUpperCase();
  if (STATUS_LABEL[status]) return STATUS_LABEL[status];
  // Dự phòng cho các trạng thái theo khâu được bổ sung trong tương lai.
  const phaseLabels: Record<string, string> = {
    CONTENT: "nội dung", EDIT: "video", ANIMATION: "chuyển động", PUBLISH: "đăng tải",
  };
  const match = status.match(/^(CONTENT|EDIT|ANIMATION|PUBLISH)_(DOING|REVIEW|DONE)$/);
  if (match) {
    const phase = phaseLabels[match[1]];
    if (match[2] === "DOING") return `Đang làm ${phase}`;
    if (match[2] === "REVIEW") return `Chờ duyệt ${phase}`;
    return `Hoàn thành ${phase}`;
  }
  // Không hiển thị mã kỹ thuật như EDIT_DOING trực tiếp cho người dùng.
  return status.replace(/_/g, " ").toLocaleLowerCase("vi");
}
function statusClass(task: Task) {
  const status = String(task.status || "TODO").toUpperCase();
  if (task.isReject || ["REJECTED"].includes(status))
    return "bg-rose-50 text-rose-700 ring-rose-100";
  if (task.isClosed || ["DONE", "COMPLETED"].includes(status) || status.endsWith("_DONE"))
    return "bg-emerald-50 text-emerald-700 ring-emerald-100";
  if (["REVIEW", "IN_REVIEW"].includes(status) || status.endsWith("_REVIEW"))
    return "bg-amber-50 text-amber-700 ring-amber-100";
  if (["IN_PROGRESS", "INPROGRESS", "DOING", "PUBLISHING"].includes(status) || status.endsWith("_DOING"))
    return "bg-blue-50 text-blue-700 ring-blue-100";
  return "bg-slate-100 text-slate-600 ring-slate-200";
}
function safeValue(v: unknown): string { return typeof v === "string" ? v : ""; }
function formatDate(v?: string) {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("vi-VN");
}
function extractUrl(value: string) {
  return value.match(/https?:\/\/[^\s]+/)?.[0]?.replace(/[\]),;.]+$/, "") || null;
}
function normalizeLinks(raw: string, name: string) {
  // Giống logic TaskDetailDrawer PC: chỉ tự thêm tên khi dòng chỉ có URL.
  return raw.split("\n").map(line => {
    const text = line.trim();
    if (!text) return "";
    const found = text.match(/https?:\/\/[^\s]+/);
    if (!found) return text;
    const remainder = text.replace(found[0], "").trim();
    return !remainder || remainder === "-" || remainder === ":"
      ? `[${name}]: ${found[0]}` : text;
  }).filter(Boolean).join("\n");
}

function isAssigned(task: Task, userId?: string, group?: LinkField["group"], field?: string) {
  if (!userId || !group) return false;
  const belongs = (primary: unknown, co: unknown) => primary === userId ||
    (Array.isArray(co) && co.some((u: any) => u?.id === userId));
  if (group === "CONTENT") return belongs(task.contentId, task.coContentUsers);
  if (group === "EDIT") return belongs(task.editorId, task.coEditorUsers);
  if (group === "ANIMATION") return belongs(task.animatorId, task.coAnimatorUsers);
  if (group === "PUBLISH") return task.publisherId === userId ||
    (field === "thumbnailLink" && belongs(task.editorId, task.coEditorUsers));
  return false;
}

function LinkEditor({ task, field, userId, userName, onUpdated }: {
  task: Task;
  field: LinkField;
  userId?: string;
  userName: string;
  onUpdated: (task: Task) => void;
}) {
  const base = safeValue(task[field.key]);
  const [draft, setDraft] = useState(base);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const firstUrl = extractUrl(base);

  useEffect(() => {
    setDraft(base);
    setSuccess(false);
    setError("");
    setWarning(null);
  }, [task.id, field.key, base]);

  const save = async () => {
    setSaving(true);
    setError("");
    setWarning(null);
    setSuccess(false);
    try {
      const finalValue = normalizeLinks(draft, userName);
      if (finalValue === base) {
        setDraft(finalValue);
        return;
      }
      const res = await fetch(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field.key]: finalValue || null, [`base_${field.key}`]: base }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Không thể lưu link.");
      const updated = data?.task || data?.updatedTask;
      if (!updated) throw new Error("API không trả dữ liệu Task sau khi lưu.");
      const mergedTask = { ...task, ...updated };
      setDraft(safeValue(mergedTask[field.key]));
      onUpdated(mergedTask);
      setSuccess(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lỗi kết nối máy chủ.");
    } finally {
      setSaving(false);
    }
  };

  const trySave = () => {
    const normalized = normalizeLinks(draft, userName);
    if (normalized === base) return;
    if (!normalized || !field.countsForKpi) { void save(); return; }
    if (task.isReject) {
      setWarning("Task đang bị Reject. Theo cơ chế hiện tại, cập nhật link có thể không phát sinh KPI mới.");
    } else if (!isAssigned(task, userId, field.group, field.key)) {
      setWarning("Bạn chưa được phân công khâu này. Link vẫn có thể lưu, nhưng sẽ không tự phát sinh KPI cho bạn.");
    } else { void save(); }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="mb-2 flex items-center justify-between gap-2">
        <label htmlFor={`${task.id}-${field.key}`} className="text-[13px] font-bold text-slate-800">{field.title}</label>
        {firstUrl && (
          <a href={firstUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600">
            Mở link <ExternalLink size={12}/>
          </a>
        )}
      </div>
      <textarea
        id={`${task.id}-${field.key}`}
        value={draft}
        onChange={e => { setDraft(e.target.value); setSuccess(false); }}
        disabled={saving || task.isClosed}
        rows={Math.max(2, Math.min(5, draft.split("\n").length + 1))}
        spellCheck={false}
        placeholder="Dán link sản phẩm vào đây (có thể nhiều dòng)…"
        className="w-full resize-y rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[13px] leading-5 text-slate-800 outline-none transition focus:border-blue-400 focus:bg-white focus:ring-2 focus:ring-blue-100 disabled:opacity-60"
      />
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="min-w-0 text-[11px] font-medium text-slate-500">
          {success ? <span className="inline-flex items-center gap-1 text-emerald-700"><Check size={13}/> Đã lưu</span> :
            draft !== base ? "Chưa lưu thay đổi" : base ? "Đã có link" : "Chưa nộp"}
        </span>
        <button type="button" onClick={trySave} disabled={saving || task.isClosed || normalizeLinks(draft, userName) === base}
          className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white shadow-sm disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400">
          {saving ? <Loader2 size={14} className="animate-spin"/> : <Send size={14}/>} Lưu link
        </button>
      </div>
      {error && <p role="alert" className="mt-2 rounded-lg bg-rose-50 px-2.5 py-2 text-xs text-rose-700">{error}</p>}
      {warning && (
        <div role="alertdialog" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
          <p className="flex gap-1.5 text-xs font-semibold leading-relaxed text-amber-900"><ShieldAlert size={16} className="shrink-0"/> {warning}</p>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setWarning(null)} className="rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs font-semibold">Hủy</button>
            <button type="button" onClick={() => { setWarning(null); void save(); }} className="rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white">Vẫn lưu link</button>
          </div>
        </div>
      )}

    </div>
  );
}

export default function MobileTasksPage() {
  const { data: session } = useSession();
  const currentUser = session?.user as { id?: string; fullName?: string; name?: string; role?: string } | undefined;
  const canCreateTask = ["ADMIN", "BAN_GIAM_DOC", "LEADER"].includes(currentUser?.role || "");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [createTeams, setCreateTeams] = useState<any[]>([]);
  const [teamsLoading, setTeamsLoading] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Task | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const latestRequest = useRef(0);
  const detailRequest = useRef(0);
  const PAGE_SIZE = 20;

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 350);
    return () => clearTimeout(t);
  }, [query]);
  useEffect(() => { setPage(1); }, [debouncedQuery]);

  const loadTasks = useCallback(async () => {
    const seq = ++latestRequest.current;
    setLoading(true);
    setError("");
    try {
      // Board API chỉ trả Task đang mở theo đúng quyền hiện tại (không bao gồm BACKLOG/đã nghiệm thu).
      const params = new URLSearchParams({ viewMode: "board", search: debouncedQuery, status: "ALL" });
      const res = await fetch(`/api/tasks?${params}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Không thể tải Task.");
      if (seq !== latestRequest.current) return;
      const result = Array.isArray(data.tasks) ? data.tasks : [];
      setTasks(result);
      setTotal(result.length);
      setTotalPages(Math.max(1, Math.ceil(result.length / PAGE_SIZE)));
    } catch (e) {
      if (seq === latestRequest.current) setError(e instanceof Error ? e.message : "Lỗi kết nối.");
    } finally {
      if (seq === latestRequest.current) setLoading(false);
    }
  }, [debouncedQuery]);

  useEffect(() => { void loadTasks(); }, [loadTasks]);

  const openTask = useCallback(async (id: string) => {
    const seq = ++detailRequest.current;
    setSelectedId(id);
    setDetail(null);
    setDetailError("");
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/tasks/${encodeURIComponent(id)}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Không thể mở Task.");
      if (seq === detailRequest.current) setDetail(data?.task || data);
    } catch (e) {
      if (seq === detailRequest.current) setDetailError(e instanceof Error ? e.message : "Lỗi tải chi tiết Task.");
    } finally {
      if (seq === detailRequest.current) setDetailLoading(false);
    }
  }, []);
  const closeTask = () => {
    detailRequest.current += 1;
    setSelectedId(null);
    setDetail(null);
    void loadTasks();
  };

  // Điều hướng trực tiếp /mobile/tasks?taskId=... (ví dụ từ thông báo).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("taskId");
    if (id) void openTask(id);
  }, [openTask]);

  // Tận dụng chính CreateTaskModal trên PC để payload và logic phân công đồng nhất.
  useEffect(() => {
    if (!isCreateOpen || !canCreateTask) return;
    let alive = true;
    setTeamsLoading(true);
    setCreateError("");
    fetch("/api/teams", { cache: "no-store" })
      .then(async res => {
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error || "Không tải được danh sách Team.");
        return json;
      })
      .then(json => { if (alive) setCreateTeams(Array.isArray(json) ? json : (Array.isArray(json?.teams) ? json.teams : [])); })
      .catch(err => { if (alive) setCreateError(err instanceof Error ? err.message : "Lỗi tải Team."); })
      .finally(() => { if (alive) setTeamsLoading(false); });
    return () => { alive = false; };
  }, [isCreateOpen, canCreateTask]);

  const createTask = async (payload: any) => {
    if (!canCreateTask || isCreating) return;
    setIsCreating(true);
    setCreateError("");
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Không thể tạo Task.");
      setIsCreateOpen(false);
      setQuery("");
      setDebouncedQuery("");
      setPage(1);
      await loadTasks();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Không thể kết nối máy chủ.");
    } finally {
      setIsCreating(false);
    }
  };

  const visibleTasks = useMemo(() =>
    tasks.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [tasks, page]);

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 px-1">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-blue-600">Không gian làm việc</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-slate-900">Công việc của tôi</h1>
          <p className="mt-1 text-xs text-slate-500">Xem Task và cập nhật link sản phẩm</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {canCreateTask && (
            <button type="button" onClick={() => setIsCreateOpen(true)}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-extrabold text-white shadow-sm active:scale-[0.98]"
              aria-label="Tạo Task mới">
              <Plus size={17}/> Tạo Task
            </button>
          )}
          <button type="button" onClick={() => void loadTasks()} aria-label="Làm mới Task" disabled={loading}
            className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-sm disabled:opacity-50">
            <RefreshCw size={18} className={loading ? "animate-spin" : ""}/>
          </button>
        </div>
      </div>

      {createError && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
          {createError}
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="relative">
          <Search size={17} className="pointer-events-none absolute left-3 top-3 text-slate-400" />
          <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm theo tên Task..."
            className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-3 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
        </div>
        <p className="mt-2 text-[11px] font-medium text-slate-400">Đang hiển thị Task chưa nghiệm thu; nhập tên để tìm nhanh.</p>
      </div>

      {error && (
        <div role="alert" className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
          <AlertCircle size={18} className="shrink-0"/>{error}
        </div>
      )}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-500"><Filter size={14}/> Danh sách Task</div>
        <span className="text-[11px] font-semibold text-slate-400">{loading ? "Đang tải..." : `${visibleTasks.length} trên trang này · ${total} Task` }</span>
      </div>
      {loading ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl bg-white py-20 text-sm text-slate-500"><Loader2 size={24} className="animate-spin text-blue-600"/> Đang tải công việc...</div>
      ) : !error && visibleTasks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-5 py-14 text-center">
          <ClipboardList size={30} className="mx-auto text-slate-300"/>
          <h2 className="mt-3 text-sm font-bold text-slate-700">Chưa có Task phù hợp</h2>
          <p className="mt-1 text-xs text-slate-500">Thử tìm từ khóa khác hoặc đổi bộ lọc.</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleTasks.map(task => (
            <button type="button" onClick={() => void openTask(task.id)} key={task.id}
              className="block w-full rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-200 active:scale-[0.995]">
              <div className="flex items-start justify-between gap-3">
                <h2 className="min-w-0 flex-1 break-words text-sm font-extrabold leading-5 text-slate-900">{task.title || "Task chưa đặt tên"}</h2>
                <ChevronRight size={18} className="mt-0.5 shrink-0 text-slate-400"/>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <span className={`rounded-full px-2.5 py-1 text-[10px] font-extrabold ring-1 ${statusClass(task)}`}>{task.isReject ? "Yêu cầu sửa" : getStatusLabel(task)}</span>
                {task.isRework && <span className="rounded-full bg-orange-50 px-2.5 py-1 text-[10px] font-bold text-orange-700">Bài sửa</span>}
                {task.priority === "URGENT" && <span className="rounded-full bg-rose-50 px-2.5 py-1 text-[10px] font-bold text-rose-700">Gấp</span>}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] font-medium text-slate-500">
                <span className="inline-flex items-center gap-1"><Tv2 size={13}/>{task.channel?.name || "Chưa gắn kênh"}</span>
                <span className="inline-flex items-center gap-1"><Clock3 size={13}/>{Number(task.duration) || 0} phút{Number(task.editExtraDuration) > 0 ? ` + ${task.editExtraDuration} nối` : ""}</span>
                <span className="inline-flex items-center gap-1">{formatDate(task.createdAt)}</span>
              </div>
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-3 px-1 pb-4">
        <button type="button" onClick={() => setPage(v => Math.max(1, v - 1))} disabled={loading || page <= 1} className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 disabled:opacity-40"><ChevronLeft size={15}/> Trước</button>
        <span className="text-xs font-semibold text-slate-500">Trang {page} / {totalPages}</span>
        <button type="button" onClick={() => setPage(v => Math.min(totalPages, v + 1))} disabled={loading || page >= totalPages} className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 disabled:opacity-40">Sau <ChevronRight size={15}/></button>
      </div>

      {selectedId && (
        <div className="fixed inset-0 z-[80] flex flex-col bg-slate-50 text-slate-900" role="dialog" aria-modal="true" aria-label="Chi tiết Task">
          <div className="shrink-0 border-b border-slate-200 bg-white px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))]">
            <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
              <button type="button" onClick={closeTask} className="flex min-h-10 items-center gap-1.5 rounded-xl bg-slate-100 px-3 text-sm font-bold text-slate-700"><ArrowLeft size={17}/> Trở lại</button>
              <span className="min-w-0 truncate text-xs font-bold text-slate-500">Chi tiết công việc</span>
              <button type="button" aria-label="Đóng chi tiết" onClick={closeTask} className="flex size-10 items-center justify-center rounded-xl border border-slate-200"><X size={19}/></button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[max(24px,env(safe-area-inset-bottom))] pt-4 sm:px-5">
            <div className="mx-auto max-w-3xl space-y-4">
              {detailLoading ? <div className="flex flex-col items-center gap-2 py-24 text-sm text-slate-500"><Loader2 size={24} className="animate-spin text-blue-600"/>Đang tải chi tiết...</div>
              : detailError ? <div role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{detailError}</div>
              : detail && (
                <>
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <div className="mb-2 flex flex-wrap gap-2"><span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ring-1 ${statusClass(detail)}`}>{detail.isReject ? "Yêu cầu sửa" : getStatusLabel(detail)}</span>{detail.isRework && <span className="rounded-full bg-orange-50 px-2.5 py-1 text-[10px] font-bold text-orange-700">Bài sửa</span>}</div>
                    <h2 className="break-words text-xl font-black leading-snug text-slate-900">{detail.title || "Task chưa đặt tên"}</h2>
                    <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500"><span className="inline-flex items-center gap-1"><Tv2 size={13}/>{detail.channel?.name || "Chưa gắn kênh"}</span><span className="inline-flex items-center gap-1"><Clock3 size={13}/>{Number(detail.duration) || 0} phút{Number(detail.editExtraDuration) > 0 ? ` + ${detail.editExtraDuration} nối (EDIT/PUBLISH)` : ""}</span></p>
                    {detail.isClosed && <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">Task đã nghiệm thu: giao diện Mobile chỉ cho xem link.</p>}
                  </div>
                  <div className="rounded-2xl border border-blue-100 bg-blue-50/70 px-3 py-2.5 text-xs leading-relaxed text-blue-900">
                    <span className="font-bold">Cách nộp:</span> Dán link vào đúng khâu rồi bấm <b>Lưu link</b>. Mobile sử dụng API PATCH hiện tại để ghi nhận báo cáo và KPI như trên PC.
                  </div>
                  {GROUPS.map(group => {
                    const Icon = group.icon;
                    return <section key={group.key} className="space-y-2.5">
                      <div className="flex items-center gap-2 px-1 pt-1"><span className={`flex size-8 items-center justify-center rounded-xl ${group.color}`}><Icon size={17}/></span><h3 className="text-[13px] font-black uppercase tracking-wide text-slate-800">{group.label}</h3></div>
                      {LINK_FIELDS.filter(f => f.group === group.key).map(field => (
                        <LinkEditor key={`${detail.id}-${field.key}`} task={detail} field={field} userId={currentUser?.id}
                          userName={currentUser?.fullName || currentUser?.name || "Tôi"}
                          onUpdated={updated => { setDetail(updated); setTasks(list => list.map(t => t.id === updated.id ? { ...t, ...updated } : t)); }}/>
                      ))}
                    </section>;
                  })}
                  <p className="pb-3 text-center text-[11px] text-slate-400">Dữ liệu được lưu trực tiếp vào Task hiện tại.</p>
                </>
              )}
            </div>
          </div>
        </div>
      )}
      {canCreateTask && (
        <CreateTaskModal
          isOpen={isCreateOpen && !teamsLoading}
          onClose={() => { if (!isCreating) setIsCreateOpen(false); }}
          teams={createTeams}
          initialData={undefined}
          onSubmit={createTask}
          isSubmitting={isCreating}
          errors={createError ? { submit: createError } : {}}
        />
      )}
      {isCreateOpen && teamsLoading && (
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-900/40" role="status">
          <div className="flex items-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-semibold text-slate-700 shadow-xl">
            <Loader2 size={18} className="animate-spin text-blue-600"/> Đang tải dữ liệu tạo Task...
          </div>
        </div>
      )}
    </div>
  );
}
