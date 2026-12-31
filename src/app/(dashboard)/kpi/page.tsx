"use client";

import { useState, useEffect } from "react";
import { useSession } from "next-auth/react";
import { TrendingUp, Calendar, Users, ChevronLeft, ChevronRight, Database, Download, Loader2, Lock } from "lucide-react";
import { useToast } from "@/app/component/ToastProvider";

import KpiEmployeeDetail from "./components/KpiEmployeeDetail";
import KpiTeamTable from "./components/KpiTeamTable";
import KpiDrawer from "./components/KpiDrawer";
import TaskLogManager from "./components/TaskLogManager";

import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';

// 🚀 HÀM 1: SINH TEXT TUẦN CHUẨN THEO THÁNG (LỊCH VIỆT NAM: THỨ 2 - CHỦ NHẬT)
function getWeekData(year: number, month: number, weekNumber: number) {
    const totalDays = new Date(year, month, 0, 12, 0, 0).getDate();
    const firstDayOfMonth = new Date(year, month - 1, 1, 12, 0, 0);
    const startDayOfWeek = firstDayOfMonth.getDay();

    const isFirstDaySunday = startDayOfWeek === 0;

    // Tuần 1 bắt đầu từ mùng 2 (Thứ 2) nếu mùng 1 là Chủ Nhật
    let startDay = isFirstDaySunday ? 2 : 1;
    let endDay = isFirstDaySunday ? 8 : 1 + (7 - startDayOfWeek);

    // Tính toán cho các tuần từ tuần 2 trở đi
    if (weekNumber > 1) {
        const firstWeekEnd = isFirstDaySunday ? 8 : 1 + (7 - startDayOfWeek);
        startDay = firstWeekEnd + (weekNumber - 2) * 7 + 1;
        endDay = startDay + 6;
    }

    // Ép ngày kết thúc không vượt quá ngày cuối tháng
    endDay = Math.min(endDay, totalDays);

    const startOfWeek = new Date(year, month - 1, startDay, 12, 0, 0);
    const endOfWeek = new Date(year, month - 1, endDay, 12, 0, 0);

    const pad = (num: number) => num.toString().padStart(2, '0');
    const label = `Tuần ${weekNumber} (${pad(startDay)}/${pad(month)}/${year} - ${pad(endDay)}/${pad(month)}/${year})`;

    return { start: startOfWeek, end: endOfWeek, label };
}

// 🚀 HÀM 2: TÍNH SỐ TUẦN HỢP LỆ TRONG THÁNG (CẮT GỌN TRONG THÁNG ĐÓ)
function getAvailableWeeks(year: number, month: number) {
    const totalDays = new Date(year, month, 0, 12, 0, 0).getDate();
    const firstDayOfMonth = new Date(year, month - 1, 1, 12, 0, 0);
    const startDayOfWeek = firstDayOfMonth.getDay();

    const isFirstDaySunday = startDayOfWeek === 0;
    const firstWeekEnd = isFirstDaySunday ? 8 : 1 + (7 - startDayOfWeek);

    const remainingDays = totalDays - firstWeekEnd;
    const totalWeeks = 1 + (remainingDays > 0 ? Math.ceil(remainingDays / 7) : 0);

    return Array.from({ length: totalWeeks }, (_, i) => i + 1);
}

// 🚀 HÀM 3: LẤY THÔNG TIN TUẦN HIỆN TẠI VÀO HÔM NAY (ÉP CHUẨN GIỜ VIỆT NAM)
function getCurrentWeekInfo() {
    const today = new Date();
    // Khử múi giờ của Server, ép cứng về múi giờ Việt Nam (UTC+7)
    const localTime = today.getTime();
    const localOffset = today.getTimezoneOffset() * 60000;
    const utc = localTime + localOffset;
    const vietnamTime = new Date(utc + (3600000 * 7));

    let year = vietnamTime.getFullYear();
    let month = vietnamTime.getMonth() + 1;
    const date = vietnamTime.getDate();

    const firstDayOfMonth = new Date(year, month - 1, 1, 12, 0, 0);
    const startDayOfWeek = firstDayOfMonth.getDay();

    const isFirstDaySunday = startDayOfWeek === 0;
    const firstWeekEnd = isFirstDaySunday ? 8 : 1 + (7 - startDayOfWeek);

    let week = 1;

    // Xử lý ngoại lệ: Nếu hôm nay đúng là mùng 1 VÀ mùng 1 là Chủ Nhật
    // => Ngày này thuộc về tuần cuối cùng của tháng trước
    if (isFirstDaySunday && date === 1) {
        // Lùi về tháng trước
        const prevMonthDate = new Date(year, month - 2, 1, 12, 0, 0);
        year = prevMonthDate.getFullYear();
        month = prevMonthDate.getMonth() + 1;

        // Tính số tuần của tháng trước để lấy tuần cuối cùng
        const prevTotalDays = new Date(year, month, 0, 12, 0, 0).getDate();
        const prevFirstDayOfWeek = prevMonthDate.getDay();
        const prevIsFirstDaySunday = prevFirstDayOfWeek === 0;
        const prevFirstWeekEnd = prevIsFirstDaySunday ? 8 : 1 + (7 - prevFirstDayOfWeek);

        const remainingDays = prevTotalDays - prevFirstWeekEnd;
        week = 1 + (remainingDays > 0 ? Math.ceil(remainingDays / 7) : 0);
    }
    // Các ngày bình thường khác trong tháng
    else if (date > firstWeekEnd) {
        week = 2 + Math.floor((date - firstWeekEnd - 1) / 7);
    }

    return { year, month, week };
}

export default function KpiDashboard() {
    const { data: session } = useSession();
    const currentUser = session?.user as any;
    const userRole = currentUser?.role || "CONTENT";
    const teamId = currentUser?.teamId;
    const { showToast } = useToast();

    const isHighLevel = ["BAN_GIAM_DOC", "ADMIN", "HR", "KE_TOAN"].includes(userRole);
    const isManager = ["LEADER", "BAN_GIAM_DOC", "ADMIN", "HR", "KE_TOAN"].includes(userRole);

    const canFilterTeam = isHighLevel || currentUser?.isTeamLeader || currentUser?.permissions?.includes("MENU_TEAMS");

    const [mainTab, setMainTab] = useState<'KPI' | 'LOGS'>('KPI');

    const [teams, setTeams] = useState<any[]>([]);
    const [selectedTeamFilter, setSelectedTeamFilter] = useState<string>("ALL");

    const queryTeamId = canFilterTeam ? selectedTeamFilter : teamId;

    const currentInfo = getCurrentWeekInfo();
    const [selectedYear, setSelectedYear] = useState(currentInfo.year);
    const [selectedMonth, setSelectedMonth] = useState(currentInfo.month);
    const [selectedWeek, setSelectedWeek] = useState(currentInfo.week);

    const [currentPage, setCurrentPage] = useState(1);
    const itemsPerPage = 10;

    const [viewingUserId, setViewingUserId] = useState<string | null>(null);
    const [isDrawerOpen, setIsDrawerOpen] = useState(false);

    const [kpiList, setKpiList] = useState<any[]>([]);
    const [weekInfo, setWeekInfo] = useState<any>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [isExporting, setIsExporting] = useState(false);

    const availableWeeks = getAvailableWeeks(selectedYear, selectedMonth);

    useEffect(() => {
        const maxWeek = availableWeeks[availableWeeks.length - 1];
        if (selectedWeek !== 0 && selectedWeek > maxWeek) {
            setSelectedWeek(maxWeek);
        }
    }, [selectedMonth, selectedYear, availableWeeks]);

    useEffect(() => {
        if (canFilterTeam) {
            fetch("/api/teams").then(res => res.ok ? res.json() : []).then(setTeams);
        }
    }, [canFilterTeam]);

    const fetchKpiData = async () => {
        setIsLoading(true);
        try {
            if (isManager) {
                if (!queryTeamId) {
                    setIsLoading(false);
                    return;
                }

                const url = `/api/kpi?teamId=${queryTeamId}&year=${selectedYear}&month=${selectedMonth}&week=${selectedWeek}`;

                const res = await fetch(url);
                const data = await res.json();
                if (res.ok) {
                    setKpiList(data.kpiList || []);
                    setWeekInfo(data.weekData);
                } else {
                    showToast("error", data.error || "Không thể tải dữ liệu");
                }
            } else {
                if (!currentUser?.id) return;
                const res = await fetch(`/api/kpi/${currentUser.id}?year=${selectedYear}&month=${selectedMonth}&week=${selectedWeek}`);
                const data = await res.json();

                if (res.ok) {
                    setKpiList([data]);
                    setViewingUserId(data.userId);
                } else {
                    showToast("error", data.error || "Không thể tải dữ liệu");
                }
            }
        } catch (error) {
            showToast("error", "Lỗi kết nối máy chủ");
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        if (mainTab === 'KPI') {
            setCurrentPage(1);
            if (currentUser) fetchKpiData();
        }
    }, [selectedYear, selectedMonth, selectedWeek, selectedTeamFilter, currentUser, mainTab]);

    useEffect(() => {
        if (isManager && kpiList.length > 0 && !viewingUserId) {
            const me = kpiList.find(k => k.userId === currentUser?.id);
            if (me) setViewingUserId(me.userId);
        }
    }, [kpiList, currentUser, viewingUserId, isManager]);

    const handleUpdateTarget = async (userId: string, newTarget: string | number, targetDetails: any[] = [], note: string = "") => {
        const targetNum = parseInt(newTarget as string);
        if (isNaN(targetNum) || targetNum < 0) return;

        setKpiList(prev => prev.map(k => {
            if (k.userId === userId) {
                const oldT = k.targetValue !== targetNum ? k.targetValue : k.oldTargetValue;
                const newPercent = targetNum > 0 ? Math.round((k.actualValue / targetNum) * 100) : 0;
                return { ...k, targetValue: targetNum, oldTargetValue: oldT, percent: newPercent, targetDetails, note };
            }
            return k;
        }));

        try {
            const res = await fetch("/api/kpi", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    userId, year: selectedYear, month: selectedMonth, weekNumber: selectedWeek,
                    targetValue: targetNum, targetDetails, note
                })
            });

            if (res.ok) {
                showToast("success", "Đã chốt chỉ tiêu chi tiết!");
            } else {
                showToast("error", "Lỗi lưu dữ liệu. Đang tải lại bảng...");
                fetchKpiData();
            }
        } catch (error) {
            showToast("error", "Mất kết nối server");
            fetchKpiData();
        }
    };

    const handleExportExcelThang = async () => {
        setIsExporting(true);
        try {
            const normalizeJob = (role: string) => {
                if (!role) return 'CONTENT';
                const r = String(role).toUpperCase();
                if (r.includes('EDIT')) return 'EDIT';
                if (r.includes('ANIMAT') || r.includes('CHUYỂN') || r.includes('CHUYEN')) return 'ANIMATION';
                if (r.includes('CONTENT')) return 'CONTENT';
                if (r.includes('PUBLISH') || r.includes('QUẢN') || r.includes('QUAN')) return 'PUBLISH';
                return 'GENERAL';
            };

            const getLogJobCategory = (log: any) => {
                if (log.jobCategory) return normalizeJob(log.jobCategory);
                const text = String(log.details || "").toLowerCase();
                if (text.includes("gán thủ công")) return "MANUAL";
                if (text.includes("kịch bản") || text.includes("bố cục")) return "CONTENT";
                if (text.includes("prj thô") || text.includes("link project") || text.includes("audio") || text.includes("âm thanh") || text.includes("video render")) return "EDIT";
                if (text.includes("chuyển động")) return "ANIMATION";
                if (text.includes("đã đăng") || text.includes("thumbnail")) return "PUBLISH";
                return "GENERAL";
            };

            // Giống API KPI: phút thực tế EDIT và PUBLISH đều gồm phút nối.
            // Thời lượng trong targetDetails vẫn là phút/bài đã giao (không cộng phút nối).
            const getActualLogMinutes = (log: any): number => {
                const baseMinutes = Math.max(0, Number(log.task?.duration) || 0);
                const job = getLogJobCategory(log);
                const extraMinutes = (job === 'EDIT' || job === 'PUBLISH')
                    ? Math.max(0, Number(log.task?.editExtraDuration) || 0)
                    : 0;
                return baseMinutes + extraMinutes;
            };

            const currentRealInfo = getCurrentWeekInfo();
            let weeksToExport = [...availableWeeks];
            if (selectedYear === currentRealInfo.year && selectedMonth === currentRealInfo.month) {
                weeksToExport = weeksToExport.filter(w => w <= currentRealInfo.week);
            }

            const weekPromises = weeksToExport.map(async w => {
                const res = await fetch(`/api/kpi?teamId=${queryTeamId}&year=${selectedYear}&month=${selectedMonth}&week=${w}`);
                if (!res.ok) throw new Error(`Không thể tải KPI tuần ${w} (HTTP ${res.status})`);
                return res.json();
            });
            const adjustmentPromises = weeksToExport.map(async w => {
                const res = await fetch(`/api/kpi/adjustments?teamId=${encodeURIComponent(String(queryTeamId || "ALL"))}&year=${selectedYear}&month=${selectedMonth}&week=${w}`);
                if (!res.ok) throw new Error(`Không thể tải điều chỉnh tuần ${w} (HTTP ${res.status})`);
                return res.json();
            });
            const [weeksData, adjustmentsData] = await Promise.all([
                Promise.all(weekPromises), Promise.all(adjustmentPromises)
            ]);
            const adjustmentByWeek = new Map<number, Map<string, any>>();
            adjustmentsData.forEach((data: any, index: number) => {
                adjustmentByWeek.set(weeksToExport[index], new Map(
                    (data.adjustments || []).map((entry: any) => [entry.userId, entry])
                ));
            });
            const getTargetKey = (channelName: string, jobCategory: string, duration: number, isRework: boolean) =>
                JSON.stringify([
                    String(channelName || "Khác").trim().replace(/\s+/g, " ").toLocaleLowerCase("vi"),
                    jobCategory,
                    Number(duration) || 0,
                    jobCategory === "PUBLISH" ? false : Boolean(isRework)
                ]);

            const userMap = new Map();

            weeksData.forEach((weekRes, index) => {
                const w = weeksToExport[index];
                const list = weekRes.kpiList || [];

                list.forEach((userKpi: any) => {
                    if (!userMap.has(userKpi.userId)) {
                        userMap.set(userKpi.userId, {
                            id: userKpi.userId,
                            fullName: userKpi.fullName,
                            role: userKpi.role,
                            teamName: userKpi.teamName || "Chưa có team",
                            weeks: {},
                            targets: new Map(),
                            userNote: "" 
                        });
                    }

                    const uData = userMap.get(userKpi.userId);
                    uData.weeks[w] = userKpi;
                    const userAdjustment = adjustmentByWeek.get(w)?.get(userKpi.userId);
                    if (userAdjustment) {
                        if (!uData.adjustments) uData.adjustments = {};
                        uData.adjustments[w] = userAdjustment;
                    }
                    
                    if (userKpi.note && userKpi.note.trim() !== "") {
                        uData.userNote = userKpi.note;
                    }

                    if (userKpi.targetDetails && userKpi.targetDetails.length > 0) {
                        userKpi.targetDetails.forEach((td: any) => {
                            const safeDuration = Number(td.duration) || 0;
                            const safeJobCategory = normalizeJob(td.jobCategory || td.job || "GENERAL");
                            const safeRework = safeJobCategory === 'PUBLISH' ? false : Boolean(td.isRework);
                            const safeChannelName = td.channelName || "Khác";

                            const tKey = getTargetKey(safeChannelName, safeJobCategory, safeDuration, safeRework);
                            if (!uData.targets.has(tKey)) {
                                uData.targets.set(tKey, {
                                    channelName: safeChannelName,
                                    jobCategory: safeJobCategory,
                                    duration: safeDuration,
                                    isRework: safeRework
                                });
                            }
                        });
                    }
                    
                    if (userKpi.logs && userKpi.logs.length > 0) {
                        userKpi.logs.forEach((log: any) => {
                            if (log.isCounted && log.task) {
                                const safeJobCategory = getLogJobCategory(log);
                                const actualDuration = getActualLogMinutes(log);
                                const matchedTarget = userKpi.targetDetails?.find((td: any) =>
                                    (td.channelName || "Khác") === (log.task.channel?.name || "Khác") &&
                                    normalizeJob(td.jobCategory || td.job || "GENERAL") === safeJobCategory &&
                                    (safeJobCategory === "PUBLISH" || Boolean(td.isRework) === Boolean(log.task.isRework))
                                );
                                const safeDuration = matchedTarget ? Number(matchedTarget.duration) || 0 : actualDuration;
                                const safeRework = safeJobCategory === 'PUBLISH' ? false : Boolean(log.task.isRework);
                                const safeChannelName = log.task.channel?.name || "Khác";

                                const tKey = getTargetKey(safeChannelName, safeJobCategory, safeDuration, safeRework);
                                if (!uData.targets.has(tKey)) {
                                    uData.targets.set(tKey, {
                                        channelName: safeChannelName,
                                        jobCategory: safeJobCategory,
                                        duration: safeDuration,
                                        isRework: safeRework
                                    });
                                }
                            }
                        });
                    }
                });
            });

            // Bổ sung các dòng chỉ tiêu đã tồn tại ở lần chốt đầu tiên nhưng nay bị xóa.
            // Giữ các dòng này để Excel hiển thị điều chỉnh âm, không làm mất dấu vết.
            userMap.forEach((uData: any) => {
                Object.values(uData.adjustments || {}).forEach((adj: any) => {
                    (adj.lines || []).forEach((line: any) => {
                        const job = normalizeJob(line.jobCategory);
                        const key = getTargetKey(line.channelName, job, Number(line.duration) || 0, Boolean(line.isRework));
                        if (!uData.targets.has(key)) {
                            uData.targets.set(key, {
                                channelName: line.channelName, jobCategory: job,
                                duration: Number(line.duration) || 0,
                                isRework: job === "PUBLISH" ? false : Boolean(line.isRework)
                            });
                        }
                    });
                });
            });

            // Chỉ xuất các chỉ tiêu theo kênh/khâu thực tế.
            // Dòng "Chung / GENERAL" là dòng tổng hợp, không có trong giao KPI chi tiết.
            // Xóa cả dòng Chung nếu được tạo từ snapshot cũ, và KHÔNG tự sinh dòng mới
            // khi một tuần không có targetDetails.
            for (const u of userMap.values()) {
                for (const [key, target] of u.targets.entries()) {
                    if (
                        String(target.channelName || '').trim().toLocaleLowerCase('vi') === 'chung' &&
                        String(target.jobCategory || '').toUpperCase() === 'GENERAL'
                    ) {
                        u.targets.delete(key);
                    }
                }
            }

            // Người không có dòng KPI chi tiết nào sẽ không có dòng trống trong Excel.
            const users = Array.from(userMap.values()).filter((u: any) => u.targets.size > 0);

            if (users.length === 0) {
                showToast("error", "Không có chỉ tiêu KPI chi tiết để xuất trong tháng này.");
                setIsExporting(false);
                return;
            }

            // SẮP XẾP THEO CỤM KÊNH TRONG TỪNG TEAM.
            // Không chỉ so sánh người đứng trước: tối ưu khoảng cách của TẤT CẢ
            // nhân sự cùng kênh. Kênh chỉ có 2 người được ưu tiên đứng sát nhau.
            const normalizeChannelName = (value: unknown): string =>
                String(value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("vi");

            const getUserChannels = (user: any): Set<string> => {
                const names = Array.from(user.targets.values() as Iterable<any>)
                    .map((target: any) => normalizeChannelName(target.channelName));
                return new Set(names.filter(name =>
                    name !== "" && name !== "chung" && name !== "khác"
                ));
            };

            const teamMap = new Map<string, any[]>();
            users.forEach((user: any) => {
                const teamName = user.teamName || "Chưa có team";
                if (!teamMap.has(teamName)) teamMap.set(teamName, []);
                teamMap.get(teamName)!.push(user);
            });

            const sortedUsers: any[] = [];
            const sortedTeams = [...teamMap.keys()].sort((a, b) => a.localeCompare(b, "vi"));

            sortedTeams.forEach(teamName => {
                const teamUsers = [...teamMap.get(teamName)!].sort((a, b) =>
                    String(a.fullName || "").localeCompare(String(b.fullName || ""), "vi")
                );
                const n = teamUsers.length;
                if (n <= 1) {
                    sortedUsers.push(...teamUsers);
                    return;
                }

                // channel -> chỉ số nhân sự cùng phụ trách (không tính kênh trùng trên 1 người).
                const channelMembers = new Map<string, number[]>();
                teamUsers.forEach((user, userIndex) => {
                    getUserChannels(user).forEach(channel => {
                        if (!channelMembers.has(channel)) channelMembers.set(channel, []);
                        channelMembers.get(channel)!.push(userIndex);
                    });
                });
                const groups = [...channelMembers.values()].filter(members => members.length > 1);
                const userChannelCount = teamUsers.map(user => getUserChannels(user).size);

                // Ma trận số kênh chung để ưu tiên các vị trí kề nhau.
                const shared = Array.from({ length: n }, () => Array<number>(n).fill(0));
                groups.forEach(members => {
                    for (let i = 0; i < members.length; i++) {
                        for (let j = i + 1; j < members.length; j++) {
                            shared[members[i]][members[j]]++;
                            shared[members[j]][members[i]]++;
                        }
                    }
                });

                // Điểm PHẠT nhỏ là tốt: các thành viên của một kênh càng
                // nằm liên tiếp thì khoảng trống giữa họ càng ít.
                // Đặc biệt kênh chỉ có 2 người: cách nhau 1 vị trí là tốt nhất.
                const evaluate = (order: number[]): number => {
                    const positions = Array<number>(n).fill(0);
                    order.forEach((id, position) => { positions[id] = position; });
                    let penalty = 0;

                    groups.forEach(members => {
                        const positionList = members.map(id => positions[id]);
                        const minPos = Math.min(...positionList);
                        const maxPos = Math.max(...positionList);
                        const emptySlots = maxPos - minPos + 1 - members.length;
                        const weight = members.length === 2 ? 100 : members.length === 3 ? 25 : 10;
                        penalty += emptySlots * weight;
                    });

                    // Ưu tiên phụ: tăng số cặp nhân sự liền kề cùng kênh.
                    for (let i = 1; i < order.length; i++) {
                        penalty -= shared[order[i - 1]][order[i]] * 2;
                    }
                    return penalty;
                };

                // Cải thiện toàn bộ trật tự: thử đưa 1 người sang vị trí khác,
                // hoán đổi 2 người, và đảo 1 đoạn. Chấp nhận khi điểm tốt lên.
                const optimize = (seed: number[]): number[] => {
                    let order = [...seed];
                    let best = evaluate(order);
                    const maxPasses = 12;

                    for (let pass = 0; pass < maxPasses; pass++) {
                        let nextOrder: number[] | null = null;
                        let nextScore = best;
                        const accept = (candidate: number[]) => {
                            const score = evaluate(candidate);
                            if (score < nextScore - 0.0001) {
                                nextScore = score;
                                nextOrder = candidate;
                            }
                        };

                        for (let from = 0; from < n; from++) {
                            for (let to = 0; to < n; to++) {
                                if (from === to) continue;
                                const candidate = [...order];
                                const [moved] = candidate.splice(from, 1);
                                candidate.splice(to, 0, moved);
                                accept(candidate);
                            }
                        }
                        for (let i = 0; i < n; i++) {
                            for (let j = i + 1; j < n; j++) {
                                const swapped = [...order];
                                [swapped[i], swapped[j]] = [swapped[j], swapped[i]];
                                accept(swapped);
                                if (j > i + 1) {
                                    const reversed = [
                                        ...order.slice(0, i),
                                        ...order.slice(i, j + 1).reverse(),
                                        ...order.slice(j + 1)
                                    ];
                                    accept(reversed);
                                }
                            }
                        }
                        if (!nextOrder) break;
                        order = nextOrder;
                        best = nextScore;
                    }
                    return order;
                };

                // Nhiều điểm bắt đầu giúp tránh mắc kẹt ở kết quả tham lam cục bộ.
                const defaultOrder = Array.from({ length: n }, (_, i) => i);
                const seeds: number[][] = [defaultOrder, [...defaultOrder].reverse()];
                const connections = defaultOrder.map(i =>
                    groups.reduce((score, members) =>
                        score + (members.includes(i) ? members.length - 1 : 0), 0)
                );
                seeds.push([...defaultOrder].sort((a, b) =>
                    connections[b] - connections[a] || userChannelCount[b] - userChannelCount[a] || a - b
                ));

                // Ưu tiên thử bắt đầu từ các kênh có thành viên liên kết chéo.
                const rankedGroups = [...groups].sort((a, b) =>
                    a.length - b.length ||
                    b.reduce((sum, id) => sum + connections[id], 0) -
                    a.reduce((sum, id) => sum + connections[id], 0)
                );
                rankedGroups.slice(0, 12).forEach(members => {
                    const groupSet = new Set(members);
                    const prefix = [...members].sort((a, b) => connections[b] - connections[a] || a - b);
                    const rest = defaultOrder.filter(id => !groupSet.has(id));
                    seeds.push([...prefix, ...rest]);
                });

                let bestOrder = defaultOrder;
                let bestScore = Number.POSITIVE_INFINITY;
                seeds.forEach(seed => {
                    const candidate = optimize(seed);
                    const score = evaluate(candidate);
                    if (score < bestScore) {
                        bestScore = score;
                        bestOrder = candidate;
                    }
                });

                sortedUsers.push(...bestOrder.map(index => teamUsers[index]));
            });

            // Không thay đổi phần tạo bảng, KPI hay mergeCells phía dưới.
            users.splice(0, users.length, ...sortedUsers);

            const workbook = new ExcelJS.Workbook();
            workbook.calcProperties.fullCalcOnLoad = true;
            const ws = workbook.addWorksheet(`KPI_Thang_${selectedMonth}`);

            const noteRow = ws.addRow(['', 'Ghi chú:', 'Màu đậm là không làm']);
            noteRow.height = 25;
            noteRow.getCell(2).font = { name: 'Times New Roman', size: 12, bold: true, color: { argb: 'FFFF0000' } };
            noteRow.getCell(2).alignment = { vertical: 'middle', horizontal: 'center' };
            noteRow.getCell(3).font = { name: 'Times New Roman', size: 12, bold: true, color: { argb: 'FFFF0000' } };
            noteRow.getCell(3).alignment = { vertical: 'middle', horizontal: 'left' };
            ws.mergeCells('C1:E1'); 

            const cols = [
                { width: 5 },  // 1. STT
                { width: 15 }, // 2. TEAM
                { width: 25 }, // 3. HỌ TÊN
                { width: 15 }, // 4. CÔNG VIỆC
                { width: 22 }, // 5. KÊNH
            ];
            for (let i = 1; i <= weeksToExport.length; i++) {
                cols.push({ width: 15 }); // 6. Khâu (Job)
                cols.push({ width: 12 }); // 7. Phút
                cols.push({ width: 12 }); // 8. KPI tại chốt đầu
                cols.push({ width: 12 }); // 9. Điều chỉnh trong tuần
                cols.push({ width: 12 }); // 10. KPI sau điều chỉnh
                cols.push({ width: 12 }); // 11. KPI Hoàn thành
                cols.push({ width: 12 }); // 12. %
            }
            cols.push({ width: 18 }); // CỘT % TRUNG BÌNH THÁNG
            cols.push({ width: 35 }); // CỘT GHI CHÚ
            ws.columns = cols;

            const row2 = ws.addRow([]);
            row2.height = 40;
            ws.mergeCells('A2:E2'); 
            const titleCell = ws.getCell('A2');
            titleCell.value = `THÁNG ${selectedMonth}`;
            titleCell.font = { name: 'Times New Roman', size: 18, bold: true, color: { argb: 'FFFF0000' } };
            titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00FFFF' } };
            titleCell.alignment = { vertical: 'middle', horizontal: 'center' };

            for (let i = 0; i < weeksToExport.length; i++) {
                const w = weeksToExport[i];
                const startCol = 5 + (i * 7) + 1;
                const endCol = startCol + 6;

                ws.mergeCells(2, startCol, 2, endCol);
                const weekCell = ws.getCell(2, startCol);

                const { start: sd, end: ed } = getWeekData(selectedYear, selectedMonth, w);
                const pad = (num: number) => num.toString().padStart(2, '0');
                const dateStr = `(${pad(sd.getDate())}-${pad(ed.getDate())}/${pad(ed.getMonth() + 1)})`;

                weekCell.value = `KHỐI LƯỢNG CÔNG VIỆC TUẦN ${w}\n${dateStr}`;
                weekCell.font = { name: 'Times New Roman', size: 10, bold: true };
                weekCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00FFFF' } };
                weekCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
            }

            const monthPercentColIndex = 5 + (weeksToExport.length * 7) + 1;
            const finalColIndex = monthPercentColIndex + 1;

            const noteHeaderCell = ws.getCell(2, finalColIndex);
            noteHeaderCell.value = "Ghi chú";
            noteHeaderCell.font = { name: 'Times New Roman', size: 10, bold: true, color: { argb: 'FFFF0000' } };
            noteHeaderCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00FFFF' } };
            noteHeaderCell.alignment = { vertical: 'middle', horizontal: 'center' };

            const headers = ['STT', 'TEAM', 'HỌ TÊN NHÂN SỰ', 'CÔNG VIỆC', 'KÊNH PHỤ TRÁCH'];
            for (let i = 0; i < weeksToExport.length; i++) {
                headers.push('Khâu (Job)', 'Thời lượng video (phút)', 'KPI được giao/Tuần (Lần chốt đầu)', 'Điều chỉnh trong tuần', 'KPI sau điều chỉnh', 'KPI hoàn thành/Tuần', 'Mức độ hoàn thành');
            }
            headers.push('', ''); // Cột % tháng đã merge hàng 2-3; Ghi chú để trống hàng 3
            
            const row3 = ws.addRow(headers);
            row3.height = 45;
            row3.eachCell((cell, colNum) => {
                if (colNum < finalColIndex) {
                    cell.font = { name: 'Times New Roman', size: 10, bold: true };
                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00FFFF' } };
                    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
                }
                cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
            });

            // Cột % tổng tháng: tỷ lệ tổng phút thực tế / tổng phút KPI giao.
            ws.mergeCells(2, monthPercentColIndex, 3, monthPercentColIndex);
            const monthPercentHeaderCell = ws.getCell(2, monthPercentColIndex);
            monthPercentHeaderCell.value = "% TỔNG CẢ THÁNG\n(Tổng phút thực tế / KPI giao)";
            monthPercentHeaderCell.font = { name: 'Times New Roman', size: 10, bold: true, color: { argb: 'FF000000' } };
            monthPercentHeaderCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00FFFF' } };
            monthPercentHeaderCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

            for (let i = 1; i <= finalColIndex; i++) {
                ws.getCell(2, i).border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
            }

            let startRow = 4;
            let currentTeamStr = "";
            let startTeamRow = 4;

            users.forEach((u, uIdx) => {
                const targetList = Array.from(u.targets.values());
                targetList.sort((a: any, b: any) => (a.channelName || "").localeCompare(b.channelName || ""));

                const numRows = targetList.length;

                targetList.forEach((tg: any, tIdx: number) => {
                    const rowData = [];
                    rowData.push(uIdx + 1);
                    rowData.push(u.teamName);
                    rowData.push(u.fullName);

                    let roleStr = u.role;
                    if (roleStr === "CONTENT") roleStr = "Content";
                    if (roleStr === "EDITOR") roleStr = "Edit";
                    if (roleStr === "PUBLISHER") roleStr = "QLK";
                    rowData.push(roleStr);

                    rowData.push(tg.channelName || "Chung");

                    for (let i = 0; i < weeksToExport.length; i++) {
                        const w = weeksToExport[i];
                        const weekKpi = u.weeks[w];

                        let jobLabel = "-";
                        let tMins: string | number = tg.duration || 0;
                        let giao: number | string = "";
                        let dieuChinh: number | string = "";
                        let sauDieuChinh: number | string = 0;
                        let hoanThanh: number | string = 0;
                        let percentStr = "";

                        if (weekKpi) {
                            if (tIdx === 0) {
                                percentStr = `${weekKpi.percent || 0}%`;
                            }

                            const adjustmentRecord = u.adjustments?.[w];
                            const lineKey = getTargetKey(tg.channelName, tg.jobCategory, tg.duration, tg.isRework);
                            const lineChange = adjustmentRecord?.lines?.find((line: any) => line.key === lineKey);
                            // Nếu chưa chốt hoặc không khôi phục được snapshot, không đoán KPI gốc.
                            if (adjustmentRecord?.baselineStatus === "AVAILABLE") {
                                giao = lineChange?.originalCount ?? 0;
                                // Điều chỉnh là công thức Excel: KPI sau chỉnh - KPI giao.
                            }
                            if (tg.channelName === 'Chung' && tg.jobCategory === 'GENERAL') {
                                sauDieuChinh = weekKpi.targetValue || 0;
                                hoanThanh = weekKpi.actualValue || 0;
                                if (adjustmentRecord?.baselineStatus === "AVAILABLE") {
                                    giao = adjustmentRecord.originalTargetValue ?? "";
                                    // Công thức Excel sẽ tính lại theo hai ô trên cùng dòng.
                                }
                            } else {
                                if (weekKpi.targetDetails && weekKpi.targetDetails.length > 0) {
                                    const matchedDetails = weekKpi.targetDetails.filter((d: any) =>
                                        getTargetKey(d.channelName || "Khác", normalizeJob(d.jobCategory || d.job || "GENERAL"), Number(d.duration), Boolean(d.isRework)) === lineKey
                                    );
                                    if (matchedDetails.length > 0) {
                                        // Gom các dòng trùng kênh / khâu / phút / loại bài.
                                        sauDieuChinh = matchedDetails.reduce((sum: number, d: any) => sum + (Number(d.targetCount) || 0), 0);
                                        hoanThanh = matchedDetails.reduce((sum: number, d: any) => sum + (Number(d.actualCount) || 0), 0);
                                    }
                                }

                                // Chỉ dùng đếm log khi tuần này hoàn toàn không có targetDetails.
                                // Khi đã có chỉ tiêu, số hoàn thành phải lấy theo phân bổ
                                // actualCount của API để không đếm trùng/sai Smart Filter.
                                if ((!weekKpi.targetDetails || weekKpi.targetDetails.length === 0) && weekKpi.logs?.length) {
                                    let actualCount = 0;
                                    weekKpi.logs.forEach((log: any) => {
                                        if (log.isCounted && log.task) {
                                            const lDur = getActualLogMinutes(log);
                                            const lChan = log.task.channel?.name || "Khác";
                                            const lJob = getLogJobCategory(log);
                                            const lRew = lJob === 'PUBLISH' ? false : Boolean(log.task.isRework);
                                            if (lDur === tg.duration && lRew === tg.isRework && lChan === tg.channelName && lJob === tg.jobCategory) {
                                                actualCount++;
                                            }
                                        }
                                    });
                                    hoanThanh = actualCount;
                                }
                            }

                            if (tg.jobCategory === 'PUBLISH') jobLabel = 'Publish';
                            else if (tg.jobCategory === 'EDIT') jobLabel = 'Editor';
                            else if (tg.jobCategory === 'CONTENT') jobLabel = 'Content';
                            else if (tg.jobCategory === 'ANIMATION') jobLabel = 'Chuyển động';
                            else jobLabel = tg.jobCategory === 'GENERAL' ? 'Chung' : tg.jobCategory;

                            if (tg.isRework && tg.jobCategory !== 'PUBLISH') jobLabel += " (Sửa)";
                        }

                        rowData.push(jobLabel, tMins, giao, dieuChinh, sauDieuChinh, hoanThanh, percentStr);
                    }

                    // Đồng bộ API KPI tháng: tổng phút thực tế / tổng phút KPI giao.
                    // Không lấy trung bình cộng % các tuần (và không làm tròn từng tuần).
                    // Trường hợp không có chỉ tiêu chi tiết, API fallback theo tổng số bài.
                    const monthTargetMinutes = weeksToExport.reduce(
                        (sum, w) => sum + (Number(u.weeks[w]?.totalTargetMinutes) || 0), 0
                    );
                    const monthActualMinutes = weeksToExport.reduce(
                        (sum, w) => sum + (Number(u.weeks[w]?.totalActualMinutes) || 0), 0
                    );
                    const monthTargetCount = weeksToExport.reduce(
                        (sum, w) => sum + (Number(u.weeks[w]?.targetValue) || 0), 0
                    );
                    const monthActualCount = weeksToExport.reduce(
                        (sum, w) => sum + (Number(u.weeks[w]?.actualValue) || 0), 0
                    );
                    const monthAvgPercent = monthTargetMinutes > 0
                        ? (monthActualMinutes / monthTargetMinutes) * 100
                        : monthTargetCount > 0 ? (monthActualCount / monthTargetCount) * 100 : 0;

                    rowData.push(tIdx === 0 ? monthAvgPercent / 100 : "");
                    rowData.push(tIdx === 0 ? (u.userNote || "") : "");

                    const r = ws.addRow(rowData);
                    // Điều chỉnh được tính bằng công thức, không lấy giá trị cố định từ API.
                    // Cột mỗi tuần: [Job, Phút, KPI giao, Điều chỉnh, KPI sau chỉnh, Hoàn thành, %].
                    weeksToExport.forEach((_, weekIndex) => {
                        const weekColStart = 6 + weekIndex * 7;
                        const originalCell = r.getCell(weekColStart + 2);
                        const adjustmentCell = r.getCell(weekColStart + 3);
                        const adjustedCell = r.getCell(weekColStart + 4);
                        const original = originalCell.value;
                        const adjusted = adjustedCell.value;

                        // Giữ trống khi thiếu snapshot của lần chốt đầu, không suy đoán KPI gốc.
                        if (typeof original !== 'number' || typeof adjusted !== 'number') {
                            adjustmentCell.value = null;
                            return;
                        }

                        adjustmentCell.value = {
                            formula: `IF(OR(NOT(ISNUMBER(${originalCell.address})),NOT(ISNUMBER(${adjustedCell.address}))),"",${adjustedCell.address}-${originalCell.address})`,
                            result: adjusted - original,
                        };
                        adjustmentCell.numFmt = '+0;-0;0';
                    });
                    r.eachCell((cell, colNum) => {
                        cell.font = { name: 'Times New Roman', size: 11 };
                        cell.alignment = { vertical: 'middle', horizontal: 'center' };
                        cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };

                        if (colNum === monthPercentColIndex) {
                            cell.numFmt = '0.00%';
                            cell.font = {
                                name: 'Times New Roman', size: 12, bold: true,
                                color: { argb: monthAvgPercent >= 100 ? 'FF008000' : 'FFFF0000' }
                            };
                            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFE0' } };
                        } else if (colNum === finalColIndex) {
                            cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
                            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
                        } else if (colNum > 5 && colNum < finalColIndex) {
                            const weekIndex = Math.floor((colNum - 6) / 7);
                            const weekColIndex = (colNum - 6) % 7;
                            const colGiao = 6 + (weekIndex * 7) + 4; // KPI sau điều chỉnh
                            const colHoanThanh = 6 + (weekIndex * 7) + 5;
                            
                            const valGiao = r.getCell(colGiao).value;
                            const valHoanThanh = r.getCell(colHoanThanh).value;

                            const isKhongLam = (!valGiao || valGiao === 0) && (!valHoanThanh || valHoanThanh === 0);
                            const isPercentCol = weekColIndex === 6;

                            // TÔ NỀN
                            if (isKhongLam && !isPercentCol) {
                                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFCC9999' } }; 
                                if (cell.value === 0 && (weekColIndex === 5)) cell.value = ''; 
                            } else {
                                if (uIdx % 2 === 0) {
                                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2EFDA' } };
                                } else {
                                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };
                                }
                            }

                            if (weekColIndex === 3 && cell.value && typeof cell.value === 'object' && 'result' in cell.value) {
                                const diff = Number(cell.value.result) || 0;
                                cell.font = { name: 'Times New Roman', size: 11, bold: true,
                                    color: { argb: diff > 0 ? 'FF008000' : diff < 0 ? 'FFFF0000' : 'FF1E293B' } };
                                cell.numFmt = '+0;-0;0';
                            }

                            // TÔ ĐỎ CHỮ %
                            if (isPercentCol) {
                                const valPercentStr = cell.value;
                                if (typeof valPercentStr === 'string' && valPercentStr.includes('%')) {
                                    const numValue = parseFloat(valPercentStr.replace('%', ''));
                                    if (!isNaN(numValue) && numValue < 100) {
                                        cell.font = { name: 'Times New Roman', size: 11, bold: true, color: { argb: 'FFFF0000' } }; 
                                    }
                                }
                            }
                        } else {
                            if (uIdx % 2 === 0) {
                                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2EFDA' } };
                            } else {
                                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };
                            }
                        }
                    });
                });

                if (numRows > 1) {
                    ws.mergeCells(startRow, 1, startRow + numRows - 1, 1);
                    ws.mergeCells(startRow, 3, startRow + numRows - 1, 3);
                    ws.mergeCells(startRow, 4, startRow + numRows - 1, 4);
                    ws.mergeCells(startRow, monthPercentColIndex, startRow + numRows - 1, monthPercentColIndex);
                    ws.mergeCells(startRow, finalColIndex, startRow + numRows - 1, finalColIndex);

                    let mergeStart = startRow;
                    for (let i = 1; i < numRows; i++) {
                        const currentList = targetList as any[];
                        if (currentList[i].channelName !== currentList[i - 1].channelName) {
                            if (startRow + i - 1 > mergeStart) {
                                ws.mergeCells(mergeStart, 5, startRow + i - 1, 5);
                            }
                            mergeStart = startRow + i;
                        }
                    }
                    if (startRow + numRows - 1 > mergeStart) {
                        ws.mergeCells(mergeStart, 5, startRow + numRows - 1, 5);
                    }

                    // 🚀 ĐÃ SỬA: CHUẨN XÁC CỘT % (CỘT SỐ 10, 15,...)
                    for (let i = 0; i < weeksToExport.length; i++) {
                        const pCol = 5 + (i * 7) + 7; 
                        ws.mergeCells(startRow, pCol, startRow + numRows - 1, pCol);
                    }
                }

                if (uIdx === 0) {
                    currentTeamStr = u.teamName;
                    startTeamRow = startRow;
                } else if (u.teamName !== currentTeamStr) {
                    if (startRow - 1 > startTeamRow) {
                        ws.mergeCells(startTeamRow, 2, startRow - 1, 2);
                    }
                    currentTeamStr = u.teamName;
                    startTeamRow = startRow;
                }

                startRow += numRows;

                if (uIdx === users.length - 1) {
                    if (startRow - 1 > startTeamRow) {
                        ws.mergeCells(startTeamRow, 2, startRow - 1, 2);
                    }
                }
            });

            ws.getRow(2).height = 40;
            ws.views = [{ state: 'frozen', xSplit: 5, ySplit: 3 }];

            const buffer = await workbook.xlsx.writeBuffer();
            saveAs(new Blob([buffer]), `KPI_Thang_${selectedMonth}_${selectedYear}.xlsx`);
            showToast("success", "Đã xuất file Excel thành công!");

        } catch (error) {
            console.error(error);
            showToast("error", error instanceof Error ? error.message : "Lỗi xuất file Excel!");
        } finally {
            setIsExporting(false);
        }
    };


    if (isManager && !canFilterTeam && !queryTeamId) return <div className="h-full flex-1 p-8 text-center text-slate-500 flex items-center justify-center font-medium">Bạn chưa được phân vào Team nào để xem KPI.</div>;

    const activeKpi = kpiList.find(k => k.userId === viewingUserId);
    const totalPages = Math.ceil(kpiList.length / itemsPerPage);
    const paginatedKpiList = kpiList.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

    return (
        <div className="h-full flex flex-col p-3 md:p-8 bg-slate-50 overflow-hidden animate-fade-in relative">

            {userRole === 'ADMIN' && (
                <div className="flex gap-1 mb-4 border-b border-slate-200 shrink-0">
                    <button
                        onClick={() => setMainTab('KPI')}
                        className={`px-4 py-2.5 text-sm font-black uppercase tracking-wider transition-colors border-b-2 ${mainTab === 'KPI' ? 'border-blue-600 text-blue-700 bg-blue-50/50' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
                    >
                        Bảng Theo Dõi KPI
                    </button>
                    <button
                        onClick={() => setMainTab('LOGS')}
                        className={`px-4 py-2.5 text-sm font-black uppercase tracking-wider transition-colors border-b-2 flex items-center gap-2 ${mainTab === 'LOGS' ? 'border-rose-600 text-rose-700 bg-rose-50/50' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
                    >
                        <Database size={16} /> Quản lý Log (Dọn Rác)
                    </button>
                </div>
            )}

            {mainTab === 'LOGS' ? (
                <div className="flex-1 min-h-0">
                    <TaskLogManager teams={teams} />
                </div>
            ) : (
                <>
                    <div className="shrink-0 flex flex-col xl:flex-row justify-between items-start xl:items-center mb-4 md:mb-6 gap-3 md:gap-4">
                        <div>
                            <h1 className="text-xl md:text-2xl font-black text-slate-900 flex items-center gap-2">
                                <TrendingUp className="text-blue-600 w-5 h-5 md:w-6 md:h-6" /> Thống Kê KPI
                            </h1>
                            <p className="text-xs md:text-sm font-medium text-slate-500 mt-1 md:mt-1.5 flex items-center gap-1.5 md:gap-2">
                                <Calendar size={14} className="md:w-4 md:h-4" />
                                {selectedWeek === 0 ? `Tháng ${selectedMonth}/${selectedYear}` : getWeekData(selectedYear, selectedMonth, selectedWeek).label}
                                {kpiList.length > 0 && kpiList[0]?.isLocked && (
                                    <span className="bg-red-50 text-red-600 px-2.5 py-0.5 rounded-md border border-red-200 text-[10px] md:text-[11px] font-black uppercase flex items-center gap-1 shadow-sm ml-1 md:ml-2">
                                        <Lock size={12} strokeWidth={2.5} /> ĐÃ CHỐT SỔ (KHÓA KPI)
                                    </span>
                                )}
                            </p>
                        </div>

                        <div className="flex items-center gap-1 md:gap-2 bg-white p-1.5 md:p-2 rounded-xl shadow-sm border border-slate-200 overflow-x-auto w-full xl:w-auto custom-scrollbar-thin">

                            {canFilterTeam && (
                                <div className="flex items-center gap-1 px-2 md:px-3 border-r border-slate-200 shrink-0">
                                    <Users size={14} className="text-slate-400 md:w-4 md:h-4" />
                                    <select className="bg-transparent text-xs md:text-sm font-black text-slate-800 outline-none cursor-pointer max-w-[100px] md:max-w-[140px] truncate" value={selectedTeamFilter} onChange={(e) => setSelectedTeamFilter(e.target.value)}>
                                        <option value="ALL">Toàn công ty</option>
                                        <option value="" disabled>--- Chọn Team ---</option>
                                        {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                                    </select>
                                </div>
                            )}

                            <div className="flex items-center gap-1 px-2 md:px-3 border-r border-slate-200 shrink-0">
                                <span className="text-[10px] md:text-sm font-bold text-slate-500">Năm:</span>
                                <select
                                    aria-label="Lọc KPI theo năm"
                                    className="bg-transparent text-xs md:text-sm font-black text-slate-800 outline-none cursor-pointer"
                                    value={selectedYear}
                                    onChange={(e) => setSelectedYear(Number(e.target.value))}
                                >
                                    {Array.from(
                                        { length: Math.max(1, currentInfo.year + 2 - 2020) },
                                        (_, i) => currentInfo.year + 1 - i
                                    ).map(y => <option key={y} value={y}>{y}</option>)}
                                </select>
                            </div>

                            <div className="flex items-center gap-1 px-2 md:px-3 border-r border-slate-200 shrink-0">
                                <span className="text-[10px] md:text-sm font-bold text-slate-500">Tháng:</span>
                                <select className="bg-transparent text-xs md:text-sm font-black text-slate-800 outline-none cursor-pointer" value={selectedMonth} onChange={(e) => setSelectedMonth(Number(e.target.value))}>
                                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(m => <option key={m} value={m}>T{m}</option>)}
                                </select>
                            </div>
                            <div className="flex items-center gap-1 px-2 md:px-3 shrink-0">
                                <span className="text-[10px] md:text-sm font-bold text-slate-500">Tuần:</span>
                                <select className="bg-transparent text-xs md:text-sm font-black text-slate-800 outline-none cursor-pointer" value={selectedWeek} onChange={(e) => setSelectedWeek(Number(e.target.value))}>
                                    <option value={0}>Cả tháng</option>
                                    {availableWeeks.map(w => <option key={w} value={w}>Tuần {w}</option>)}
                                </select>
                            </div>

                            <button
                                onClick={handleExportExcelThang}
                                disabled={isExporting}
                                className="h-7 md:h-8 bg-emerald-600 hover:bg-emerald-700 text-white px-3 rounded-lg font-bold flex items-center justify-center gap-1.5 transition-all shadow-md ml-1 disabled:opacity-70 text-xs whitespace-nowrap active:scale-95"
                            >
                                {isExporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                                Xuất Báo Cáo
                            </button>
                        </div>
                    </div>

                    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                        {!isManager && (
                            <div className="flex-1 flex flex-col min-h-0">
                                <KpiEmployeeDetail activeKpi={activeKpi} isLoading={isLoading} onKpiDeleted={fetchKpiData} />
                            </div>
                        )}

                        {isManager && (
                            <div className="flex-1 flex flex-col min-h-0 bg-white rounded-xl md:rounded-[24px] border border-slate-200 shadow-sm overflow-hidden">
                                <div className="flex-1 flex flex-col min-h-0">
                                    <KpiTeamTable
                                        kpiList={paginatedKpiList}
                                        handleUpdateTarget={handleUpdateTarget}
                                        onRowClick={(id: any) => { setViewingUserId(id); setIsDrawerOpen(true); }}
                                        isLoading={isLoading}
                                        teamId={queryTeamId}
                                        year={selectedYear}
                                        month={selectedMonth}
                                        week={selectedWeek}
                                    />
                                </div>

                                {!isLoading && kpiList.length > 0 && (
                                    <div className="shrink-0 p-3 md:p-4 border-t border-slate-100 flex justify-between items-center bg-slate-50/50">
                                        <span className="text-[10px] md:text-sm text-slate-500 font-medium hidden sm:inline">
                                            Hiển thị <span className="font-bold text-slate-800">{(currentPage - 1) * itemsPerPage + 1} - {Math.min(currentPage * itemsPerPage, kpiList.length)}</span> / <span className="font-bold text-slate-800">{kpiList.length}</span>
                                        </span>
                                        <span className="text-[10px] text-slate-500 font-medium sm:hidden">
                                            Tổng: <span className="font-bold text-slate-800">{kpiList.length}</span>
                                        </span>

                                        <div className="flex items-center gap-1.5 md:gap-2">
                                            <button
                                                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                                                disabled={currentPage === 1}
                                                className="p-1.5 md:p-2 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-sm active:scale-95"
                                            >
                                                <ChevronLeft size={16} className="md:w-[18px] md:h-[18px]" />
                                            </button>

                                            <span className="text-xs md:text-sm font-black text-slate-700 px-2">
                                                {currentPage} <span className="text-slate-400 font-medium">/ {totalPages}</span>
                                            </span>

                                            <button
                                                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                                                disabled={currentPage === totalPages || totalPages === 0}
                                                className="p-1.5 md:p-2 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-sm active:scale-95"
                                            >
                                                <ChevronRight size={16} className="md:w-[18px] md:h-[18px]" />
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </>
            )}

            {isManager && mainTab === 'KPI' && (
                <KpiDrawer isOpen={isDrawerOpen} onClose={() => setIsDrawerOpen(false)} activeKpi={activeKpi} onKpiDeleted={fetchKpiData} />
            )}
        </div>
    );
}