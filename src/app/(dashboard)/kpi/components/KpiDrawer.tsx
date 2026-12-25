"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BellRing, X, UserRound, ChevronRight, History, LayoutDashboard } from "lucide-react";
import KpiEmployeeDetail from "./KpiEmployeeDetail";
import { useToast } from "@/app/component/ToastProvider";

// Cùng định dạng log với API: [HH:mm DD-MM - Người sửa]:\n• thay đổi
function parseKpiHistory(note: string): { header: string; details: string }[] {
    const text = String(note || "");
    const regex = /\[\d{2}:\d{2}\s+\d{2}[-/]\d{2}(?:[-/]\d{4})?\s*-\s*[^\]\r\n]+\]:?/g;
    const matches = [...text.matchAll(regex)];
    return matches.map((match, index) => {
        const start = match.index ?? 0;
        const end = index + 1 < matches.length ? (matches[index + 1].index ?? text.length) : text.length;
        const block = text.slice(start, end).trim();
        const firstNewline = block.indexOf("\n");
        return {
            header: (firstNewline === -1 ? block : block.slice(0, firstNewline)).trim(),
            details: firstNewline === -1 ? "" : block.slice(firstNewline + 1).trim(),
        };
    }).reverse();
}

type HistoryView = { header: string; details: string; createdAt?: string; kind?: string };

function getUnifiedHistory(activeKpi: any): HistoryView[] {
    const legacy = parseKpiHistory(activeKpi?.note || "").map((item) => ({
        ...item, kind: "LEGACY", createdAt: undefined,
    }));
    const structured = (Array.isArray(activeKpi?.kpiHistory) ? activeKpi.kpiHistory : []).map((item: any) => {
        const date = new Date(item.createdAt);
        const label = Number.isNaN(date.getTime()) ? "Không rõ thời gian" : date.toLocaleString("vi-VN", {
            timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit",
            day: "2-digit", month: "2-digit", year: "numeric",
        });
        const actionNames: Record<string, string> = {
            CREATED: "Giao KPI ban đầu", PRELOCK_EDIT: "Điều chỉnh trước chốt",
            POSTLOCK_EDIT: "Điều chỉnh sau chốt", LOCKED: "Chốt KPI", UNLOCKED: "Mở khóa KPI",
        };
        const action = actionNames[item.action] || "Chỉnh sửa KPI";
        const details = Array.isArray(item.changes) ? item.changes.map((c: unknown) => `• ${String(c)}`).join("\n") : "";
        return {
            header: `${label} · ${item.editorName || "Hệ thống"} · ${action}`,
            details,
            createdAt: item.createdAt,
            kind: item.action,
        };
    });
    // Structured history được trả về mới nhất trước; legacy có ngày thiếu năm, giữ nhóm riêng phía dưới.
    return [...structured, ...legacy];
}

interface KpiDrawerProps {
    isOpen: boolean;
    onClose: () => void;
    activeKpi: any;
    /** Làm mới KPI ở trang cha sau khi thu hồi báo cáo. */
    onKpiDeleted?: () => void | Promise<void>;
}

export default function KpiDrawer({ isOpen, onClose, activeKpi, onKpiDeleted }: KpiDrawerProps) {
    const { showToast } = useToast();
    const [mounted, setMounted] = useState(false);
    const [activeTab, setActiveTab] = useState<"detail" | "history">("detail");
    const historyLogs = getUnifiedHistory(activeKpi);

    const handleKpiDeleted = async () => {
        // Callback tùy chọn: trang KPI có thể refetch dữ liệu tại chỗ.
        // Nếu trang cha chưa truyền callback, tải lại để cập nhật mọi bảng KPI.
        if (onKpiDeleted) {
            await onKpiDeleted();
        } else {
            window.location.reload();
            return;
        }
        showToast("success", "Đã thu hồi KPI và cập nhật dữ liệu!");
    };

    useEffect(() => setMounted(true), []);

    useEffect(() => {
        if (isOpen) setActiveTab("detail");
    }, [isOpen, activeKpi?.userId]);

    // Hỗ trợ đóng bằng Escape và khóa cuộn trang khi Drawer mở.
    useEffect(() => {
        if (!isOpen) return;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") onClose();
        };
        document.addEventListener("keydown", handleKeyDown);
        return () => {
            document.body.style.overflow = previousOverflow;
            document.removeEventListener("keydown", handleKeyDown);
        };
    }, [isOpen, onClose]);

    const handleCopyReminder = async () => {
        if (!activeKpi) return;
        const pendingCount = activeKpi.logs?.filter((log: any) => log.action === "PENDING").length || 0;
        const message = `📢 BÁO CÁO KPI TUẦN - ${activeKpi.fullName}
🎯 Chỉ tiêu tuần: ${activeKpi.targetValue} bài
✅ Đã hoàn thành: ${activeKpi.actualValue} bài
⏳ Đang nợ (Chưa nộp link): ${pendingCount} bài
👉 Tiến độ hiện tại: ${activeKpi.percent}%

Vào hệ thống cập nhật link nghiệm thu công việc lẹ lên nhé! 🚀`;

        try {
            await navigator.clipboard.writeText(message);
            showToast("success", "Đã copy tin nhắn nhắc việc!");
        } catch {
            showToast("error", "Không thể copy, vui lòng thử lại!");
        }
    };

    if (!mounted) return null;

    return createPortal(
        <div
            className={`fixed inset-0 z-[99999] flex justify-end transition-[visibility] duration-300 ${isOpen ? "visible" : "invisible pointer-events-none"}`}
            aria-hidden={!isOpen}
        >
            <div
                className={`absolute inset-0 bg-slate-950/35 backdrop-blur-[2px] transition-opacity duration-300 ${isOpen ? "opacity-100" : "opacity-0"}`}
                onClick={onClose}
                aria-hidden="true"
            />

            <div
                role="dialog"
                aria-modal={isOpen}
                aria-label={`Chi tiết KPI ${activeKpi?.fullName || "nhân sự"}`}
                className={`relative flex h-full w-full min-w-0 flex-col bg-slate-50 shadow-2xl transition-transform duration-300 ease-out md:w-[92vw] md:max-w-[1120px] xl:w-[82vw] ${isOpen ? "translate-x-0" : "translate-x-full"}`}
            >
                {/* Header thấp, thông tin nhân sự và thao tác cùng một hàng */}
                <header className="z-10 flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 md:px-6 md:py-3.5">
                    <div className="flex min-w-0 items-center gap-3">
                        <div className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 sm:flex">
                            <UserRound size={18} />
                        </div>
                        <div className="min-w-0">
                            <div className="hidden items-center gap-1 text-[11px] font-medium text-slate-400 sm:flex">
                                Quản lý KPI <ChevronRight size={12} /> Chi tiết nhân sự
                            </div>
                            <h2 className="truncate text-base font-bold leading-tight text-slate-900 md:text-lg" title={activeKpi?.fullName || ""}>
                                {activeKpi?.fullName || "Chi tiết KPI"}
                            </h2>
                        </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                        <button
                            type="button"
                            onClick={handleCopyReminder}
                            disabled={!activeKpi}
                            title="Sao chép tin nhắn nhắc việc"
                            className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 text-xs font-semibold text-amber-700 transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm"
                        >
                            <BellRing size={15} />
                            <span className="hidden sm:inline">Nhắc việc</span>
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Đóng chi tiết KPI"
                            title="Đóng (Esc)"
                            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                        >
                            <X size={18} />
                        </button>
                    </div>
                </header>

                <nav className="flex shrink-0 items-center gap-1 border-b border-slate-200 bg-white px-4 sm:px-6" aria-label="Nội dung chi tiết KPI">
                    <button type="button" onClick={() => setActiveTab("detail")}
                        className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors ${activeTab === "detail" ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
                        <LayoutDashboard size={14} /> Tổng quan & sản phẩm
                    </button>
                    <button type="button" onClick={() => setActiveTab("history")}
                        className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors ${activeTab === "history" ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
                        <History size={14} /> Lịch sử sửa đổi
                        {historyLogs.length > 0 && <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">{historyLogs.length}</span>}
                    </button>
                </nav>

                {/* Chỉ cuộn trong nội dung tab đang được chọn. */}
                <main className={`min-h-0 flex-1 ${activeTab === "detail" ? "overflow-hidden p-2.5 sm:p-4 md:p-5" : "overflow-y-auto p-4 sm:p-5 md:p-6"}`}>
                    {!activeKpi ? (
                        <div className="flex h-full items-center justify-center text-sm text-slate-400">Chưa có dữ liệu KPI để hiển thị.</div>
                    ) : activeTab === "detail" ? (
                        <KpiEmployeeDetail key={String(activeKpi?.userId || "unknown")} activeKpi={activeKpi} isLoading={false} onKpiDeleted={handleKpiDeleted} />
                    ) : (
                        <section className="w-full space-y-3 text-left">
                            <div className="mb-3">
                                <h3 className="text-sm font-semibold text-slate-800">Lịch sử sửa đổi KPI</h3>
                                <p className="mt-1 text-xs text-slate-500">{historyLogs.length} sự kiện · Gồm các lần giao, sửa, khóa và mở khóa</p>
                            </div>
                            {historyLogs.length === 0 ? (
                                <div className="rounded-lg border border-slate-200 bg-white px-4 py-8 text-left text-sm text-slate-400">Chưa có lịch sử sửa đổi.</div>
                            ) : historyLogs.map((entry, index) => (
                                <article key={`${index}-${entry.header}`} className="rounded-lg border border-slate-200 bg-white px-4 py-3">
                                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
                                        <History size={13} className="shrink-0 text-slate-400" />
                                        <span>{entry.header}</span>
                                        {index === 0 && <span className="text-[10px] font-normal text-slate-400">(Mới nhất)</span>}
                                    </div>
                                    {entry.details && (
                                        <div className="mt-2 whitespace-pre-wrap break-words border-t border-slate-100 pt-2 text-xs leading-5 text-slate-600">
                                            {entry.details}
                                        </div>
                                    )}
                                </article>
                            ))}
                        </section>
                    )}
                </main>
            </div>
        </div>,
        document.body
    );
}
