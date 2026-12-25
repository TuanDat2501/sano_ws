"use client";

import { useEffect, useState } from "react";

import { CheckCircle2, Tv, Target, LayoutList, RefreshCw, ExternalLink, Trash2, Loader2 } from "lucide-react";
import { getProgressColor, InlineLoading } from "../utils";

export default function KpiEmployeeDetail({ activeKpi, isLoading, onKpiDeleted }: { activeKpi: any, isLoading: boolean, onKpiDeleted?: () => void | Promise<void> }) {
    const ownerId = String(activeKpi?.userId || "");
    const [deletionPermission, setDeletionPermission] = useState<{ ownerId: string; allowed: boolean } | null>(null);
    const [permissionError, setPermissionError] = useState<string | null>(null);
    // Server xác định team và quyền quản lý dựa trên User.teamId, isTeamLeader, role.
    // Không tin teamId truyền từ frontend; mặc định ẩn nút khi chưa kiểm tra xong.
    useEffect(() => {
        if (!ownerId) { setDeletionPermission(null); setPermissionError(null); return; }
        const controller = new AbortController();
        setDeletionPermission(null);
        setPermissionError(null);
        fetch(`/api/kpi/submissions/permissions?ownerId=${encodeURIComponent(ownerId)}`, {
            cache: "no-store", signal: controller.signal,
        })
            .then(async response => {
                const data = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(data.error || `Không thể kiểm tra quyền xóa KPI (HTTP ${response.status})`);
                return data;
            })
            .then(data => {
                if (!controller.signal.aborted) {
                    setDeletionPermission({ ownerId, allowed: data.allowed === true });
                    if (data.allowed !== true) setPermissionError("Tài khoản hiện tại chưa được API cấp quyền xóa KPI của nhân sự này.");
                }
            })
            .catch((error) => {
                if (!controller.signal.aborted) {
                    setDeletionPermission({ ownerId, allowed: false });
                    setPermissionError(error instanceof Error ? error.message : "Không kiểm tra được quyền xóa KPI");
                }
            });
        return () => controller.abort();
    }, [ownerId]);
    const isCheckingDeletePermission = Boolean(ownerId && deletionPermission?.ownerId !== ownerId);
    const canDeleteKpi = Boolean(deletionPermission?.ownerId === ownerId && deletionPermission.allowed);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [deleteError, setDeleteError] = useState<string | null>(null);

    const deleteSubmittedKpi = async (log: any) => {
        if (!canDeleteKpi || deletingId) return;
        const job = String(log.kpiJob || log.jobCategory || "");
        const confirmed = window.confirm(
            `Thu hồi KPI ${job} của sản phẩm "${log.task?.title || log.taskId}"?\n` +
            `Các báo cáo trùng của cùng sản phẩm/khâu trong tuần cũng bị thu hồi.\n` +
            `Task và link sản phẩm sẽ được giữ nguyên. Bạn có chắc chắn?`
        );
        if (!confirmed) return;
        setDeleteError(null);
        setDeletingId(log.id);
        try {
            const response = await fetch(`/api/kpi/submissions/${encodeURIComponent(log.id)}`, { method: "DELETE" });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.error || `Không thể thu hồi KPI (HTTP ${response.status})`);
            if (onKpiDeleted) await onKpiDeleted();
            else window.location.reload();
        } catch (error) {
            setDeleteError(error instanceof Error ? error.message : "Không thể thu hồi KPI");
        } finally {
            setDeletingId(null);
        }
    };
    
    // Chỉ lấy các báo cáo đã được API xác nhận hợp lệ, không đếm log trùng.
    const displayLogs = activeKpi?.logs?.filter((log: any) => log.isCounted) || [];
    // API là nguồn duy nhất phân bổ KPI chi tiết; FE chỉ hiển thị, không tính lại phân loại.
    const totalActualMinutes = Number(activeKpi?.totalActualMinutes) || 0;
    const totalTargetMinutes = Number(activeKpi?.totalTargetMinutes) || 0;
    const unmatchedActualMinutes = Number(activeKpi?.unmatchedActualMinutes) || 0;
    const unmatchedActualCount = Number(activeKpi?.unmatchedActualCount) || 0;

    // Lấy tên nhãn Báo Cáo chi tiết và tô màu chuyên nghiệp
    const getReportBadge = (log: any) => {
        let badgeText = "BÁO CÁO TỔNG";
        let badgeColor = "bg-slate-50 text-slate-600 border-slate-200";

        if (log.jobCategory) {
            switch (log.jobCategory) {
                case 'CONTENT': 
                    badgeText = "BÁO CÁO: KỊCH BẢN"; 
                    badgeColor = "bg-orange-50 text-orange-600 border-orange-200"; 
                    break;
                case 'EDIT': 
                    badgeText = "BÁO CÁO: DỰNG VIDEO/AUDIO"; 
                    badgeColor = "bg-blue-50 text-blue-600 border-blue-200"; 
                    break;
                case 'ANIMATION': 
                    badgeText = "BÁO CÁO: CHUYỂN ĐỘNG"; 
                    badgeColor = "bg-purple-50 text-purple-600 border-purple-200"; 
                    break;
                case 'PUBLISH': 
                    badgeText = "BÁO CÁO: UPLOAD / THUMB"; 
                    badgeColor = "bg-rose-50 text-rose-600 border-rose-200"; 
                    break;
                case 'MANUAL': 
                    badgeText = "BÁO CÁO: GÁN THỦ CÔNG"; 
                    badgeColor = "bg-emerald-50 text-emerald-600 border-emerald-200"; 
                    break;
            }
        } else if (log.details) {
            const detailText = String(log.details).toLowerCase();
            if (detailText.includes("kịch bản") || detailText.includes("bố cục")) {
                badgeText = "BÁO CÁO: KỊCH BẢN"; 
                badgeColor = "bg-orange-50 text-orange-600 border-orange-200";
            } else if (detailText.includes("prj thô") || detailText.includes("link project") || detailText.includes("audio") || detailText.includes("video render")) {
                badgeText = "BÁO CÁO: DỰNG VIDEO/AUDIO"; 
                badgeColor = "bg-blue-50 text-blue-600 border-blue-200";
            } else if (detailText.includes("chuyển động")) {
                badgeText = "BÁO CÁO: CHUYỂN ĐỘNG"; 
                badgeColor = "bg-purple-50 text-purple-600 border-purple-200";
            } else if (detailText.includes("đã đăng") || detailText.includes("thumbnail")) {
                badgeText = "BÁO CÁO: UPLOAD / THUMB"; 
                badgeColor = "bg-rose-50 text-rose-600 border-rose-200";
            } else if (detailText.includes("gán thủ công")) {
                badgeText = "BÁO CÁO: GÁN THỦ CÔNG"; 
                badgeColor = "bg-emerald-50 text-emerald-600 border-emerald-200";
            }
        }
        
        return { text: badgeText, color: badgeColor };
    };

    // Hàm lấy nhãn Khâu (Job Category) cho phần Giao KPI
    const getJobCategoryBadge = (categoryStr: string) => {
        switch (categoryStr) {
            case 'CONTENT': 
                return { text: "✍️ KỊCH BẢN", color: "text-orange-700 bg-orange-100 border-orange-200" };
            case 'EDIT': 
            case 'EDITOR': 
                return { text: "🎬 DỰNG VIDEO", color: "text-blue-700 bg-blue-100 border-blue-200" };
            case 'ANIMATION': 
            case 'ANIMATOR': 
                return { text: "✨ CHUYỂN ĐỘNG", color: "text-purple-700 bg-purple-100 border-purple-200" };
            case 'PUBLISH': 
            case 'PUBLISHER': 
                return { text: "🚀 QUẢN LÝ KÊNH", color: "text-rose-700 bg-rose-100 border-rose-200" };
            case 'MANUAL':
                return { text: "GÁN THỦ CÔNG", color: "text-emerald-700 bg-emerald-100 border-emerald-200" };
            default:
                return { text: "CHUNG", color: "text-slate-700 bg-slate-100 border-slate-200" };
        }
    };

    const cleanAndExtractUrl = (rawLink: string | null) => {
        if (!rawLink || typeof rawLink !== 'string') return null;
        
        const urlMatch = rawLink.match(/(https?:\/\/[^\s]+)/g);
        if (urlMatch && urlMatch.length > 0) {
            return urlMatch[0].replace(/[\])},;.]+$/, '');
        }

        if (rawLink.startsWith('http://') || rawLink.startsWith('https://')) {
            return rawLink.trim();
        }

        return null;
    };

    const getLogTaskUrl = (log: any) => {
        const task = log.task;
        if (!task) return null;

        const category = log.jobCategory || "";
        const details = String(log.details || "").toLowerCase();

        let rawLink = null;
        if (category === "CONTENT" || details.includes("kịch bản")) {
            rawLink = task.scriptLink || task.storyboardLink || task.videoLink;
        } else if (category === "EDIT" || details.includes("dựng") || details.includes("audio") || details.includes("render")) {
            rawLink = task.videoLink || task.roughProjectLink || task.audioLink;
        } else if (category === "ANIMATION" || details.includes("chuyển động")) {
            rawLink = task.animationLink || task.videoLink;
        } else if (category === "PUBLISH" || details.includes("đăng") || details.includes("thumbnail")) {
            rawLink = task.publishLink || task.thumbnailLink;
        } else {
            rawLink = task.publishLink || task.videoLink || task.scriptLink || task.thumbnailLink || task.audioLink;
        }

        return cleanAndExtractUrl(rawLink);
    };

    // Đồng bộ API KPI: báo cáo EDIT và PUBLISH đều cộng phút nối bài cũ.
    // Đây là dữ liệu hiển thị, không thay đổi kết quả KPI hoặc TaskLog.
    const getSubmittedDuration = (log: any) => {
        const baseMinutes = Math.max(0, Number(log.task?.duration) || 0);
        const category = String(log.jobCategory || '').toUpperCase();
        const details = String(log.details || '').toLowerCase();
        // Log cũ có thể không có jobCategory: dùng cùng thứ tự phân loại với API.
        const inferredCategory = category || (
            details.includes('gán thủ công') ? 'MANUAL' :
            details.includes('kịch bản') || details.includes('bố cục') ? 'CONTENT' :
            details.includes('prj thô') || details.includes('link project') || details.includes('audio') || details.includes('âm thanh') || details.includes('video render') ? 'EDIT' :
            details.includes('chuyển động') ? 'ANIMATION' :
            details.includes('đã đăng') || details.includes('thumbnail') ? 'PUBLISH' : 'GENERAL'
        );
        const extraMinutes = ['EDIT', 'PUBLISH'].includes(inferredCategory)
            ? Math.max(0, Number(log.task?.editExtraDuration) || 0)
            : 0;
        return { baseMinutes, extraMinutes, totalMinutes: baseMinutes + extraMinutes };
    };

    const overallPercent = Math.max(0, Number(activeKpi?.percent) || 0);
    const formatNumber = (value: any) => (Number(value) || 0).toLocaleString("vi-VN");

    // Chỉ hiển thị UI khi dữ liệu KPI và quyền xóa đều đã tải xong.
    // Nếu API quyền gặp lỗi, vẫn hiển thị KPI ở chế độ không được xóa.
    // Không dùng setTimeout/delay cố định, tránh hiển thị giao diện chưa đồng bộ.
    if (isLoading || (ownerId && isCheckingDeletePermission)) {
        return (
            <div className="flex h-full min-h-[320px] w-full flex-col items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white" role="status" aria-live="polite">
                <Loader2 size={30} className="animate-spin text-blue-600" aria-hidden="true" />
                <p className="text-sm font-semibold text-slate-700">Đang tải dữ liệu KPI...</p>
                <p className="text-xs text-slate-400">Đang đồng bộ số liệu và quyền thao tác</p>
            </div>
        );
    }

    return (
        <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto bg-slate-50/50 p-1 md:gap-4 md:p-2">
            {/* Tổng quan: chỉ số lớn, không dùng vòng tròn chiếm diện tích */}
            <section className="shrink-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm md:p-5">
                {isLoading ? <InlineLoading className="py-5" /> : !activeKpi ? (
                    <p className="py-4 text-center text-sm text-slate-400">Chưa có dữ liệu KPI.</p>
                ) : (
                    <>
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-extrabold text-slate-800">Tổng quan KPI</h3>
                            <span className={`rounded-full px-2.5 py-1 text-xs font-extrabold ${overallPercent >= 100 ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-700'}`}>
                                {formatNumber(overallPercent)}% hoàn thành
                            </span>
                        </div>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                            <div className="rounded-lg bg-slate-50 px-3 py-3">
                                <p className="mb-1 text-[11px] font-semibold text-slate-500">Sản phẩm</p>
                                <p className="text-xl font-extrabold leading-none text-slate-900">
                                    {formatNumber(activeKpi.actualValue)} <span className="text-sm font-semibold text-slate-400">/ {formatNumber(activeKpi.targetValue)}</span>
                                </p>
                            </div>
                            <div className="rounded-lg bg-slate-50 px-3 py-3">
                                <p className="mb-1 text-[11px] font-semibold text-slate-500">Phút thực tế</p>
                                <p className="text-xl font-extrabold leading-none text-slate-900">{formatNumber(totalActualMinutes)} <span className="text-xs font-semibold text-slate-400">phút</span></p>
                            </div>
                            <div className="col-span-2 rounded-lg bg-slate-50 px-3 py-3 sm:col-span-1">
                                <p className="mb-1 text-[11px] font-semibold text-slate-500">Mục tiêu thời lượng</p>
                                <p className="text-xl font-extrabold leading-none text-slate-900">{totalTargetMinutes > 0 ? formatNumber(totalTargetMinutes) : '—'} <span className="text-xs font-semibold text-slate-400">phút</span></p>
                            </div>
                        </div>
                        <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={Math.min(overallPercent, 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Tiến độ KPI tổng hợp">
                            <div className={`h-full rounded-full transition-all duration-500 ${getProgressColor(overallPercent).split(' ')[0]}`} style={{ width: `${Math.min(overallPercent, 100)}%` }} />
                        </div>
                    </>
                )}
            </section>

            {/* Bố cục hai cột cân đối: chỉ tiêu và sản phẩm */}
            <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(320px,0.9fr)_minmax(0,1.6fr)] lg:gap-4">
                <section className="flex min-h-[260px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:min-h-0">
                    <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-4 py-3.5">
                        <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-800"><Target size={17} className="text-blue-600" /> Chỉ tiêu chi tiết</h3>
                        <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-500">{activeKpi?.targetDetails?.length || 0} chỉ tiêu</span>
                    </div>
                    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 md:p-4">
                        {isLoading ? <InlineLoading className="py-6" /> : !activeKpi?.targetDetails?.length ? (
                            <p className="py-8 text-center text-sm text-slate-400">Chưa có chỉ tiêu chi tiết phân bổ theo kênh.</p>
                        ) : (
                            <>
                                {activeKpi.targetDetails.map((detail: any, idx: number) => {
                                    const channelTargetMins = (Number(detail.targetCount) || 0) * (Number(detail.duration) || 0);
                                    const actualDetailMinutes = Number(detail.actualMinutes) || 0;
                                    const percent = channelTargetMins > 0 ? Math.max(0, Math.round((actualDetailMinutes / channelTargetMins) * 100)) : 0;
                                    const jobBadge = getJobCategoryBadge(detail.jobCategory || detail.job);
                                    return (
                                        <div key={idx} className={`rounded-lg border p-3 ${detail.isRework ? 'border-rose-200 bg-rose-50/30' : 'border-slate-200 bg-white'}`}>
                                            <div className="mb-2 flex items-start justify-between gap-2">
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-1.5">
                                                        <Tv size={13} className="shrink-0 text-slate-400" />
                                                        <span className="truncate text-xs font-extrabold text-slate-800" title={detail.channelName || 'Kênh chung'}>{detail.channelName || 'Kênh chung'}</span>
                                                    </div>
                                                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                                                        {(detail.jobCategory || detail.job) && <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${jobBadge.color}`}>{jobBadge.text}</span>}
                                                        {detail.isRework && <span className="inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700"><RefreshCw size={10} /> Sửa lại</span>}
                                                    </div>
                                                </div>
                                                <div className="shrink-0 text-right">
                                                    <p className="text-sm font-extrabold text-slate-900">{formatNumber(detail.actualCount)} <span className="font-semibold text-slate-400">/ {formatNumber(detail.targetCount)} bài</span></p>
                                                    <p className="mt-0.5 text-[11px] font-semibold text-slate-500">{formatNumber(actualDetailMinutes)} / {formatNumber(channelTargetMins)} phút</p>
                                                </div>
                                            </div>
                                            <div className="h-1.5 overflow-hidden rounded-full bg-slate-100" aria-label={`Tiến độ phút ${percent}%`}>
                                                <div className={`h-full rounded-full ${getProgressColor(percent).split(' ')[0]}`} style={{ width: `${Math.min(percent, 100)}%` }} />
                                            </div>
                                            <p className="mt-1.5 text-[10px] text-slate-400">Yêu cầu {formatNumber(detail.duration)} phút/bài · {percent}% thời lượng</p>
                                        </div>
                                    );
                                })}
                                {unmatchedActualCount > 0 && (
                                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
                                        <p className="text-xs font-bold text-amber-800">Ngoài chỉ tiêu: {formatNumber(unmatchedActualCount)} bài · {formatNumber(unmatchedActualMinutes)} phút</p>
                                        <p className="mt-1 text-[11px] text-amber-700">Đã tính vào tổng phút, chưa ghép được chỉ tiêu phù hợp.</p>
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                </section>

                <section className="flex min-h-[300px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:min-h-0">
                    <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-4 py-3.5">
                        <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-800"><LayoutList size={17} className="text-emerald-600" /> Sản phẩm đã nộp</h3>
                        <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-500">{displayLogs.length} báo cáo hợp lệ</span>
                    </div>
                    {permissionError && <p role="status" className="mx-4 mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">Không hiển thị nút xóa: {permissionError}</p>}
                    {deleteError && <p role="alert" className="mx-4 mt-3 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">{deleteError}</p>}
                    {isLoading ? <InlineLoading className="py-8" /> : displayLogs.length === 0 ? (
                        <p className="py-12 text-center text-sm text-slate-400">Chưa có sản phẩm hợp lệ.</p>
                    ) : (
                        <div className="min-h-0 flex-1 overflow-auto">
                            <div className="divide-y divide-slate-100 md:hidden">
                                {displayLogs.map((log: any) => {
                                    const badge = getReportBadge(log);
                                    const targetUrl = getLogTaskUrl(log);
                                    return (
                                        <div key={log.id} className="space-y-2 px-4 py-3">
                                            <div className="flex items-start justify-between gap-3">
                                                <div className="min-w-0 flex-1">
                                                    {targetUrl ? <a href={targetUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-bold text-blue-700 hover:underline">{log.task?.title || 'Task không xác định'} <ExternalLink size={12} className="shrink-0" /></a> : <p className="text-sm font-bold text-slate-800">{log.task?.title || 'Task không xác định'}</p>}
                                                    <p className="mt-1 text-[11px] text-slate-500">{log.task?.channel?.name || 'Chưa gắn kênh'} · {formatNumber(getSubmittedDuration(log).totalMinutes)} phút
                                                        {getSubmittedDuration(log).extraMinutes > 0 && (
                                                            <span className="block text-[10px] text-blue-700">{formatNumber(getSubmittedDuration(log).baseMinutes)} phút gốc + {formatNumber(getSubmittedDuration(log).extraMinutes)} phút nối bài cũ</span>
                                                        )}</p>
                                                </div>
                                                <span className="shrink-0 text-[10px] text-slate-400">{new Date(log.createdAt).toLocaleDateString('vi-VN')}</span>
                                            </div>
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.color}`}>{badge.text}</span>
                                                {log.task?.isRework && <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600">Sửa lại</span>}
                                                <span className="ml-auto inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700"><CheckCircle2 size={12} /> Đã nộp</span>
                                                {canDeleteKpi && <button type="button" onClick={() => deleteSubmittedKpi(log)} disabled={!canDeleteKpi || Boolean(deletingId)} title={isCheckingDeletePermission ? "Đang kiểm tra quyền xóa" : !canDeleteKpi ? "Bạn không có quyền xóa KPI này" : "Thu hồi báo cáo KPI"} className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40">{deletingId === log.id || isCheckingDeletePermission ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />} {isCheckingDeletePermission ? "Kiểm tra quyền" : "Xóa KPI"}</button>}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                            <table className="hidden w-full min-w-[600px] table-fixed text-left md:table">
                                <thead className="sticky top-0 z-10 bg-slate-50 text-[11px] font-bold text-slate-500">
                                    <tr><th className="w-[42%] px-4 py-3">SẢN PHẨM</th><th className="w-[22%] px-3 py-3">KÊNH</th><th className="w-[13%] px-3 py-3 text-right">PHÚT</th><th className="w-[15%] px-3 py-3">NGÀY NỘP</th><th className="w-[8%] px-3 py-3 text-center">✓</th><th className="w-[11%] px-3 py-3 text-center">THAO TÁC</th></tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {displayLogs.map((log: any) => {
                                        const badge = getReportBadge(log);
                                        const targetUrl = getLogTaskUrl(log);
                                        return (
                                            <tr key={log.id} className="hover:bg-slate-50/80">
                                                <td className="px-4 py-3 align-top">
                                                    {targetUrl ? <a href={targetUrl} target="_blank" rel="noopener noreferrer" className="flex items-start gap-1 font-semibold text-blue-700 hover:underline"><span className="truncate" title={log.task?.title}>{log.task?.title || 'Task không xác định'}</span><ExternalLink size={12} className="mt-0.5 shrink-0" /></a> : <p className="truncate font-semibold text-slate-800" title={log.task?.title}>{log.task?.title || 'Task không xác định'}</p>}
                                                    <div className="mt-1 flex flex-wrap gap-1"><span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.color}`}>{badge.text}</span>{log.task?.isRework && <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600">Sửa lại</span>}</div>
                                                </td>
                                                <td className="truncate px-3 py-3 align-top text-xs text-slate-600" title={log.task?.channel?.name}>{log.task?.channel?.name || '—'}</td>
                                                <td className="px-3 py-3 text-right align-top text-xs font-semibold text-slate-700">
                                                    <span className="block">{formatNumber(getSubmittedDuration(log).totalMinutes)}</span>
                                                    {getSubmittedDuration(log).extraMinutes > 0 && (
                                                        <span className="mt-1 block whitespace-nowrap text-[10px] font-medium text-blue-700" title="Phút gốc + phút nối bài cũ">
                                                            {formatNumber(getSubmittedDuration(log).baseMinutes)} gốc + {formatNumber(getSubmittedDuration(log).extraMinutes)} nối
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-3 py-3 align-top text-xs text-slate-500"><span className="block">{new Date(log.createdAt).toLocaleDateString('vi-VN')}</span><span className="text-[10px]">{new Date(log.createdAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span></td>
                                                <td className="px-3 py-3 text-center align-top"><CheckCircle2 size={16} className="mx-auto text-emerald-600" aria-label="Đã nộp" /></td>
                                                {canDeleteKpi && <td className="px-3 py-3 text-center align-top"><button type="button" onClick={() => deleteSubmittedKpi(log)} disabled={!canDeleteKpi || Boolean(deletingId)} title={isCheckingDeletePermission ? "Đang kiểm tra quyền xóa" : !canDeleteKpi ? "Bạn không có quyền xóa KPI này" : "Thu hồi báo cáo KPI"} className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40">{deletingId === log.id || isCheckingDeletePermission ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />} {isCheckingDeletePermission ? "Đang kiểm tra" : ""}</button></td>}
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}
