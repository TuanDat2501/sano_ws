"use client";

import { useState, useEffect, useCallback } from "react";
import { Network, Loader2, Save, CalendarDays, AlertCircle } from "lucide-react";
import ReactFlow, { Background, Controls, MiniMap, addEdge, useNodesState, useEdgesState } from "reactflow";
import "reactflow/dist/style.css";
import dagre from "dagre";

import { useToast } from "@/app/component/ToastProvider";

import PermissionGuard from "@/app/component/PermissionGuard";
import CustomNode from "./CustomNode";
import OrgNodeDrawer from "./OrgNodeDrawer";

const nodeTypes = {
    custom: CustomNode,
};

// Cùng quy tắc hiển thị KPI với CustomNode: dòng hợp lệ hoặc một dòng KPI 0 mặc định.
const countDisplayKpiRows = (details: unknown, fallbackZero: boolean): number => {
    const rows = Array.isArray(details) ? details : [];
    const count = rows.filter((td: any) => td && td.targetCount !== null && td.targetCount !== undefined && td.targetCount !== '' && Number.isFinite(Number(td.targetCount)) && Number(td.targetCount) >= 0).length;
    return count || (fallbackZero ? 1 : 0);
};

const getLayoutedElements = (nodes: any[], edges: any[], direction = 'TB') => {
    const dagreGraph = new dagre.graphlib.Graph();
    dagreGraph.setDefaultEdgeLabel(() => ({}));
    
    // Đã chỉnh ranksep lên 30 để có không gian cho dây nối, nodesep là 40
    dagreGraph.setGraph({ rankdir: direction, nodesep: 30, ranksep: 10 }); 

    nodes.forEach((node) => {
        const nodeWidth = 260; // Giữ nguyên chiều rộng cố định
        let estimatedHeight = 0;

        // --- BẮT ĐẦU TÍNH TOÁN CHIỀU CAO ƯỚC LƯỢNG ---
        if (node.data.isGroup) {
            // 1. Node Nhóm (Nhiều nhân sự)
            estimatedHeight += 40; // Padding top/bottom + Tên Role (Tiêu đề)
            
            if (node.data.users && node.data.users.length > 0) {
                node.data.users.forEach((u: any) => {
                    estimatedHeight += 24; // Chiều cao cơ bản cho tên nhân sự
                    
                    // Nhóm dưới kênh: thiếu targetDetails vẫn hiển thị KPI: 0 bài.
                    estimatedHeight += countDisplayKpiRows(u.targetDetails, true) * 20;
                });
            }

            // Tính phần hiển thị Bài Dư
            if (node.data.nodeSurplus && node.data.nodeSurplus.length > 0) {
                estimatedHeight += 16; // Đường viền border-t + padding
                estimatedHeight += (node.data.nodeSurplus.length * 20); // Mỗi dòng dư
            }

        } else {
            // 2. Node Đơn lẻ (Kênh, Giám đốc, v.v.)
            estimatedHeight += 40; // Padding cơ bản

            if (node.data.role && node.data.role !== 'Kênh') {
                estimatedHeight += 24; // Tên Role
            }
            
            estimatedHeight += 24; // Tên (Label)

            // KPI chỉ hiện ở Node Kênh; các cấp cao hơn không hiện chỉ tiêu.
            if (String(node.data.role || '').trim().toUpperCase() === 'KÊNH') {
                estimatedHeight += countDisplayKpiRows(node.data.targetDetails, true) * 20;
            }

            // Tính số dòng Dư (Nếu không phải các node hệ thống)
            const role = node.data.role;
            if (node.data.nodeSurplus && node.data.nodeSurplus.length > 0 && 
                role !== 'Kênh' && role !== 'Phòng Ban' && role !== 'Team' && role !== 'Sơ đồ tổ chức') {
                estimatedHeight += 16;
                estimatedHeight += (node.data.nodeSurplus.length * 20);
            }
        }
        
        // Đảm bảo chiều cao tối thiểu để không bị lỗi UI, cộng thêm một chút buffer (20px) cho chắc chắn
        estimatedHeight = Math.max(estimatedHeight, 80); 
        // --- KẾT THÚC TÍNH TOÁN ---

        // Khai báo cho Dagre kích thước ĐỘNG của từng node
        dagreGraph.setNode(node.id, { width: nodeWidth, height: estimatedHeight }); 
        
        // Lưu lại kích thước đã tính vào node object để dùng ở bước sau
        node.__estimatedWidth = nodeWidth;
        node.__estimatedHeight = estimatedHeight;
    });

    edges.forEach((edge) => { dagreGraph.setEdge(edge.source, edge.target); });
    
    dagre.layout(dagreGraph);
    
    // 1. Áp dụng tọa độ cơ bản từ thuật toán Dagre
    nodes.forEach((node) => {
        const nodeWithPosition = dagreGraph.node(node.id);
        node.targetPosition = 'top'; 
        node.sourcePosition = 'bottom';
        node.position = { 
            x: nodeWithPosition.x - node.__estimatedWidth / 2, 
            y: nodeWithPosition.y - node.__estimatedHeight / 2 
        };
    });

    // --- 2. ÁP DỤNG TỌA ĐỘ CƠ BẢN VÀ HẬU XỬ LÝ (VUỐT LINE) ---
    const nodeMap = new Map();
    nodes.forEach((node) => {
        const nodeWithPosition = dagreGraph.node(node.id);
        node.targetPosition = 'top'; 
        node.sourcePosition = 'bottom';
        node.position = { 
            x: nodeWithPosition.x - node.__estimatedWidth / 2, 
            y: nodeWithPosition.y - node.__estimatedHeight / 2 
        };
        nodeMap.set(node.id, node);
    });

    // 2A. Bước 1: Kéo dãn/thu gọn trục Y (Top-Down) và Ép thẳng trục X cho các khâu dưới Kênh
    const snapChildrenToParentY = (parentId: string) => {
        const parentNode = nodeMap.get(parentId);
        if (!parentNode) return;

        const childEdges = edges.filter(e => e.source === parentId);
        
        childEdges.forEach(edge => {
            const childNode = nodeMap.get(edge.target);
            if (childNode) {
                
                let currentGap = 25; 
                if (childNode.data.role === 'Kênh' || childNode.id.startsWith('channel_')) {
                    currentGap = 40; 
                } else if (childNode.data.isGroup || childNode.id.startsWith('group_')) {
                    currentGap = 15; 
                }
                
                // Kéo Y sát lại
                childNode.position.y = parentNode.position.y + parentNode.__estimatedHeight + currentGap;
                
                // Căn thẳng X (Chỉ cho các khâu dưới Kênh)
                if (parentNode.data.role === 'Kênh' || parentNode.data.isGroup || parentNode.id.startsWith('group_')) {
                    childNode.position.x = parentNode.position.x + (parentNode.__estimatedWidth - childNode.__estimatedWidth) / 2;
                }

                snapChildrenToParentY(childNode.id);
            }
        });
    };

    // Bắt đầu vuốt Y từ các cấp cao nhất (Team -> Leader -> QLK -> Kênh)
    // LƯU Ý QUAN TRỌNG: Để đảm bảo vuốt từ trên xuống, ta gọi từ Team/Sơ đồ
    nodes.filter(n => n.data.role === 'Team' || n.data.role === 'Sơ đồ tổ chức').forEach(rootNode => {
        snapChildrenToParentY(rootNode.id);
    });
    
    // Vuốt cho các nhánh lẻ tẻ (nếu có)
    nodes.filter(n => n.id.startsWith('user_unassigned_')).forEach(uNode => {
         snapChildrenToParentY(uNode.id); 
    });


    // 2B. BƯỚC 2 (RULE MỚI): CĂN GIỮA TRỤC X CHO NODE CHA DỰA TRÊN NODE CON (Bottom-Up)
    // Chúng ta cần tìm xem node cha nào đang có nhiều nhánh con rẽ ra (như QLK, Leader, Team)
    // Và đặt nó vào điểm chính giữa của các node con đó.

    const centerParentXBasedOnChildren = (parentId: string) => {
        const parentNode = nodeMap.get(parentId);
        if (!parentNode) return;

        const childEdges = edges.filter(e => e.source === parentId);
        if (childEdges.length === 0) return; // Không có con thì bỏ qua

        // Phải gọi đệ quy cho các con căn giữa trước (bottom-up)
        childEdges.forEach(edge => centerParentXBasedOnChildren(edge.target));

        // Nếu node cha này là "Kênh" hoặc các Khâu bên dưới, thì nó đã được ép thẳng hàng (bước 2A) rồi, bỏ qua
        if (parentNode.data.role === 'Kênh' || parentNode.data.isGroup || parentNode.id.startsWith('group_')) {
            return;
        }

        // TÍNH TRUNG BÌNH CỘNG TRỤC X CỦA CÁC NODE CON
        let minChildX = Infinity;
        let maxChildX = -Infinity;
        let maxChildWidth = 0;

        childEdges.forEach(edge => {
            const childNode = nodeMap.get(edge.target);
            if (childNode) {
                if (childNode.position.x < minChildX) minChildX = childNode.position.x;
                if (childNode.position.x > maxChildX) {
                    maxChildX = childNode.position.x;
                    maxChildWidth = childNode.__estimatedWidth;
                }
            }
        });

        // Điểm chính giữa của toàn bộ khối con
        const childrenCenter = (minChildX + maxChildX + maxChildWidth) / 2;
        
        // Đặt X của cha vào điểm chính giữa đó
        parentNode.position.x = childrenCenter - (parentNode.__estimatedWidth / 2);
    };

    // Bắt đầu quá trình căn giữa X ngược từ trên cùng (nó sẽ tự động đi xuống tận cùng rồi tính ngược lên)
    nodes.filter(n => n.data.role === 'Sơ đồ tổ chức' || n.data.role === 'Team').forEach(rootNode => {
        centerParentXBasedOnChildren(rootNode.id);
    });
    // ==========================================

    // 3. Dọn dẹp dữ liệu tạm
    nodes.forEach(node => {
        delete node.__estimatedWidth;
        delete node.__estimatedHeight;
    });

    return { nodes, edges };
};

const getAvailableWeeks = (year: number, month: number) => {
    if (!year || !month) return [];
    const totalDays = new Date(year, month, 0, 12, 0, 0).getDate();
    const firstDayOfMonth = new Date(year, month - 1, 1, 12, 0, 0);
    const startDayOfWeek = firstDayOfMonth.getDay();

    const isFirstDaySunday = startDayOfWeek === 0;
    const firstWeekEnd = isFirstDaySunday ? 8 : 1 + (7 - startDayOfWeek);

    const remainingDays = totalDays - firstWeekEnd;
    const totalWeeks = 1 + (remainingDays > 0 ? Math.ceil(remainingDays / 7) : 0);
    return Array.from({ length: totalWeeks }, (_, i) => i + 1);
};

const getCurrentWeekInfo = () => {
    const today = new Date();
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

    // Xử lý ngoại lệ: Hôm nay là mùng 1 và rơi vào Chủ Nhật
    if (isFirstDaySunday && date === 1) {
        const prevMonthDate = new Date(year, month - 2, 1, 12, 0, 0);
        year = prevMonthDate.getFullYear();
        month = prevMonthDate.getMonth() + 1;
        
        const prevTotalDays = new Date(year, month, 0, 12, 0, 0).getDate();
        const prevFirstDayOfWeek = prevMonthDate.getDay();
        const prevIsFirstDaySunday = prevFirstDayOfWeek === 0;
        const prevFirstWeekEnd = prevIsFirstDaySunday ? 8 : 1 + (7 - prevFirstDayOfWeek);
        
        const remainingDays = prevTotalDays - prevFirstWeekEnd;
        week = 1 + (remainingDays > 0 ? Math.ceil(remainingDays / 7) : 0);
    } else if (date > firstWeekEnd) {
        week = 2 + Math.floor((date - firstWeekEnd - 1) / 7);
    }

    return { year, month, week };
};

const getWeekDateRange = (year: number, month: number, weekNumber: number) => {
    if (!year || !month || !weekNumber) return "";
    const totalDays = new Date(year, month, 0, 12, 0, 0).getDate();
    const firstDayOfMonth = new Date(year, month - 1, 1, 12, 0, 0);
    const startDayOfWeek = firstDayOfMonth.getDay();
    
    const isFirstDaySunday = startDayOfWeek === 0;

    let startDay = isFirstDaySunday ? 2 : 1;
    let endDay = isFirstDaySunday ? 8 : 1 + (7 - startDayOfWeek);

    if (weekNumber > 1) {
        const firstWeekEnd = isFirstDaySunday ? 8 : 1 + (7 - startDayOfWeek);
        startDay = firstWeekEnd + (weekNumber - 2) * 7 + 1;
        endDay = startDay + 6;
    }

    endDay = Math.min(endDay, totalDays);

    const pad = (n: number) => n.toString().padStart(2, '0');
    return `(${pad(startDay)}/${pad(month)} - ${pad(endDay)}/${pad(month)})`;
};

const normalizeGroupRole = (role: string) => {
    if (!role) return 'UNKNOWN';
    const r = String(role).toUpperCase();
    if (r.includes('EDIT')) return 'EDITOR';
    if (r.includes('CONTENT')) return 'CONTENT';
    if (r.includes('IT')) return 'IT';
    if (r.includes('ANIMAT')) return 'ANIMATOR';
    if (['PUBLISHER', 'PUBLISH', 'CHANNEL_MANAGER', 'QUAN_LY', 'QUẢN LÝ', 'QUẢN LÝ KÊNH'].includes(r)) return 'PUBLISHER';
    return r;
};

// Đồng bộ dữ liệu bài dư mới nhất vào các node của bản chụp lịch sử.
// Không thay đổi vị trí, cạnh nối, nhân sự hoặc KPI trong snapshot.
const normalizeSurplusRole = (value: any): string => {
    const role = String(value || "").trim().toUpperCase();
    if (role === "EDIT" || role === "EDITOR") return "EDITOR";
    if (role === "ANIMATION" || role === "ANIMATOR") return "ANIMATOR";
    if (["PUBLISH", "PUBLISHER", "CHANNEL_MANAGER", "QUAN_LY", "QUẢN LÝ KÊNH"].includes(role)) return "PUBLISHER";
    return role;
};

const sumSurplusByDuration = (rows: any[]) => {
    const counts = new Map<number, number>();
    rows.forEach(row => {
        const duration = Number(row.duration) || 0;
        counts.set(duration, (counts.get(duration) || 0) + (Number(row.count) || 0));
    });
    return [...counts.entries()]
        .map(([duration, count]) => ({ duration, count }))
        .sort((a, b) => b.duration - a.duration);
};

const updateSnapshotSurplus = (savedNodes: any[], savedEdges: any[], surplusChannels: any[]) => {
    const byChannel = new Map<string, any[]>();
    surplusChannels.forEach((channel: any) => {
        byChannel.set(String(channel.channelId), Array.isArray(channel.details) ? channel.details : []);
    });

    const childrenBySource = new Map<string, string[]>();
    savedEdges.forEach((edge: any) => {
        const children = childrenBySource.get(edge.source) || [];
        children.push(edge.target);
        childrenBySource.set(edge.source, children);
    });

    return savedNodes.map((node: any) => {
        let details: any[] | null = null;
        const role = normalizeSurplusRole(node.data?.role);

        if (node.data?.isGroup && node.id.startsWith('group_')) {
            // Node ID được tạo theo mẫu group_${channelId}_${role}.
            const suffix = `_${node.data.role}`;
            const channelId = node.id.endsWith(suffix)
                ? node.id.slice('group_'.length, -suffix.length)
                : null;
            if (channelId && byChannel.has(channelId)) {
                details = (byChannel.get(channelId) || []).filter((d: any) => normalizeSurplusRole(d.jobCategory) === role);
            }
        } else if (node.id.startsWith('qlk_') && role === 'PUBLISHER') {
            // Bài dư QLK = bài dư PUBLISHER của tất cả kênh trực thuộc node QLK.
            const childIds = childrenBySource.get(node.id) || [];
            details = childIds
                .filter(id => id.startsWith('channel_'))
                .flatMap(id => byChannel.get(id.slice('channel_'.length)) || [])
                .filter((d: any) => normalizeSurplusRole(d.jobCategory) === 'PUBLISHER');
        }

        if (details === null) return node;
        return {
            ...node,
            data: { ...node.data, nodeSurplus: sumSurplusByDuration(details) }
        };
    });
};

// Làm mới KPI theo database nhưng giữ nguyên bố cục và thành viên của snapshot.
// API /api/users/org-chart trả về currentWeekStats theo tuần đã chọn.
const updateSnapshotKpi = (savedNodes: any[], savedEdges: any[], freshUsers: any[]) => {
    const usersById = new Map<string, any>(freshUsers.map((u: any) => [String(u.id), u]));

    const getDetails = (user: any): any[] =>
        Array.isArray(user?.currentWeekStats?.targetDetails) ? user.currentWeekStats.targetDetails : [];

    // KPI của Node Kênh thuộc quản lý kênh nối trực tiếp phía trên.
    // Giữ nguyên quan hệ QLK -> Kênh trong sơ đồ đã lưu, không lấy KPI từ tất cả thành viên.
    const nodesById = new Map<string, any>(savedNodes.map((node: any) => [String(node.id), node]));
    const parentByChild = new Map<string, string>();
    savedEdges.forEach((edge: any) => parentByChild.set(String(edge.target), String(edge.source)));

    const forChannelRole = (details: any[], channelId: string | null, role: string): any[] => {
        const normalizedRole = normalizeGroupRole(role);
        return details.filter((td: any) => {
            // Giữ quy tắc cũ: chỉ tiêu chung (không gắn channelId) có thể áp vào Node khâu.
            if (channelId && td.channelId && String(td.channelId) !== channelId) return false;
            return normalizeGroupRole(td.jobCategory || td.job || 'CONTENT') === normalizedRole;
        });
    };

    return savedNodes.map((node: any) => {
        const data = node.data || {};
        if (data.isGroup && Array.isArray(data.users)) {
            const channelId = node.id.startsWith('group_')
                ? node.id.slice('group_'.length, -(`_${data.role}`).length)
                : null;
            const updatedUsers = data.users.map((member: any) => {
                const uid = member.id || member.userId || member.fullUserObj?.id;
                const fresh = uid ? usersById.get(String(uid)) : undefined;
                if (!fresh) return member;
                const targetDetails = forChannelRole(getDetails(fresh), channelId, data.role);
                return {
                    ...member,
                    targetDetails,
                    fullUserObj: { ...member.fullUserObj, currentWeekStats: fresh.currentWeekStats },
                };
            });
            return { ...node, data: { ...data, users: updatedUsers } };
        }

        const role = String(data.role || '').trim().toUpperCase();

        // KHÔI PHỤC LOGIC GỐC: KPI Node Kênh được lấy từ QLK trực tiếp quản lý kênh đó.
        // Node không có QLK giữ KPI cũ nếu không xác định được nguồn (không bịa KPI).
        if (role === 'KÊNH' || node.id.startsWith('channel_')) {
            const channelId = String(data.fullChannelObj?.id || node.id.replace(/^channel_/, ''));
            const qlkNode = nodesById.get(parentByChild.get(String(node.id)) || '');
            if (!qlkNode || !String(qlkNode.id).startsWith('qlk_')) return node;
            const managerId = qlkNode.data?.fullUserObj?.id || qlkNode.data?.userId;
            const manager = managerId ? usersById.get(String(managerId)) : undefined;
            if (!manager) return node;

            // Đúng như lúc dựng sơ đồ gốc: channelId chính xác + PUBLISHER hoặc UNKNOWN.
            const targetDetails = getDetails(manager).filter((td: any) => {
                if (String(td.channelId || '') !== channelId) return false;
                const job = normalizeGroupRole(td.jobCategory || '');
                return job === 'PUBLISHER' || job === 'UNKNOWN';
            });
            return { ...node, data: { ...data, targetDetails } };
        }

        if (['PHÒNG BAN', 'TEAM', 'SƠ ĐỒ TỔ CHỨC'].includes(role) || data.isSystemNode) return node;
        const userId = data.fullUserObj?.id || data.userId || data.employeeId ||
            (node.id.startsWith('user_unassigned_') ? node.id.slice('user_unassigned_'.length) :
             node.id.startsWith('user_') ? node.id.slice('user_'.length) : null);
        const fresh = userId ? usersById.get(String(userId)) : undefined;
        if (!fresh) return node;

        const allDetails = getDetails(fresh);
        let targetDetails: any[];
        if (role === 'LEADER') {
            // Đồng bộ với nhánh tạo Node LEADER ban đầu.
            targetDetails = allDetails.filter((td: any) => !td.channelId || td.jobCategory === 'LEADER');
        } else if (node.id.startsWith('qlk_')) {
            // Node quản lý kênh: chỉ lấy chỉ tiêu PUBLISH theo các kênh con của mình.
            // Giữ dữ liệu dạng rỗng của snapshot nếu trước đây chưa hiển thị KPI tại node này.
            targetDetails = Array.isArray(data.targetDetails) && data.targetDetails.length === 0
                ? []
                : allDetails.filter((td: any) => normalizeGroupRole(td.jobCategory || td.job || '') === 'PUBLISHER');
        } else {
            targetDetails = allDetails;
        }
        return {
            ...node,
            data: {
                ...data,
                targetDetails,
                fullUserObj: { ...data.fullUserObj, currentWeekStats: fresh.currentWeekStats },
            },
        };
    });
};

export default function OrgChartPage() {
    const { showToast } = useToast();
    const [loading, setLoading] = useState(true);
    const [isDrawerOpen, setIsDrawerOpen] = useState(false);
    const [selectedNodeData, setSelectedNodeData] = useState<any>(null);

    const [nodes, setNodes, onNodesChange] = useNodesState([]);
    const [edges, setEdges, onEdgesChange] = useEdgesState([]);

    const [isSaving, setIsSaving] = useState(false);
    const [isCurrentWeek, setIsCurrentWeek] = useState(false);
    const [isViewingSaved, setIsViewingSaved] = useState(false);
    const [isUnsavedWarning, setIsUnsavedWarning] = useState(false);

    const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
    const [selectedMonth, setSelectedMonth] = useState<number>(0);
    const [selectedWeek, setSelectedWeek] = useState<number>(0);

    const onNodeClick = useCallback((event: React.MouseEvent, node: any) => {
        let currentId = node.id;
        let foundChannelName = node.data.channelName || "";
        let foundTeamName = node.data.teamName || node.data.fullUserObj?.teamName || node.data.fullUserObj?.team?.name || "";

        if (!foundChannelName || !foundTeamName) {
            let maxDepth = 10;
            let curr = currentId;
            while (maxDepth > 0) {
                const parentEdge = edges.find((e: any) => e.target === curr);
                if (!parentEdge) break;

                const parentNode = nodes.find((n: any) => n.id === parentEdge.source);
                if (!parentNode) break;

                if (!foundChannelName && (parentNode.data.role === "Kênh" || parentNode.data.fullChannelObj)) {
                    foundChannelName = parentNode.data.fullChannelObj?.name || parentNode.data.label || "";
                }

                if (!foundTeamName && parentNode.data.role === "Team") {
                    foundTeamName = parentNode.data.label || "";
                }

                curr = parentNode.id;
                maxDepth--;
            }
        }

        setSelectedNodeData({
            ...node.data,
            nodeId: node.id,
            resolvedChannelName: foundChannelName,
            resolvedTeamName: foundTeamName
        });
        setIsDrawerOpen(true);
    }, [nodes, edges]);

    useEffect(() => {
        const { year, month, week } = getCurrentWeekInfo();
        setSelectedYear(year);
        setSelectedMonth(month);
        setSelectedWeek(week);
    }, []);

    useEffect(() => {
        const { year, month, week } = getCurrentWeekInfo();
        setIsCurrentWeek(selectedYear === year && selectedMonth === month && selectedWeek === week);
    }, [selectedYear, selectedMonth, selectedWeek]);

    const fetchOrgChartData = useCallback((forceLiveGenerate = false, autoSave = false) => {
        if (!selectedMonth || !selectedWeek) return;
        setLoading(true);

        const { year: curY, month: curM, week: curW } = getCurrentWeekInfo();
        const isCurrent = selectedYear === curY && selectedMonth === curM && selectedWeek === curW;

        fetch(`/api/org-chart/save?year=${selectedYear}&month=${selectedMonth}&week=${selectedWeek}`)
            .then(res => res.json())
            .then(savedRes => {
                const hasSavedData = savedRes.data && savedRes.data.chartData;

                if (!isCurrent && !hasSavedData && !forceLiveGenerate) {
                    setNodes([]);
                    setEdges([]);
                    setIsViewingSaved(false);
                    setIsUnsavedWarning(true);
                    setLoading(false);
                    return;
                }

                if (hasSavedData && !forceLiveGenerate) {
                    // Snapshot giữ vị trí, dây nối và người trong nhóm; KPI + bài dư lấy mới từ DB.
                    const savedNodes = savedRes.data.chartData.nodes || [];
                    const savedEdges = savedRes.data.chartData.edges || [];
                    Promise.all([
                        fetch(`/api/users/org-chart?year=${selectedYear}&month=${selectedMonth}&week=${selectedWeek}`, { cache: 'no-store' })
                            .then(async res => {
                                if (!res.ok) throw new Error(`Lỗi cập nhật KPI (${res.status})`);
                                const data = await res.json();
                                if (!Array.isArray(data)) throw new Error('Dữ liệu nhân sự/KPI không hợp lệ');
                                return data;
                            }),
                        fetch(`/api/surplus/channel?year=${selectedYear}&month=${selectedMonth}&week=${selectedWeek}&includeInactive=1`, { cache: 'no-store' })
                            .then(async res => {
                                if (!res.ok) throw new Error(`Lỗi cập nhật bài dư (${res.status})`);
                                return res.json();
                            }),
                    ])
                        .then(([freshUsers, surplusRes]) => {
                            const syncedKpi = updateSnapshotKpi(savedNodes, savedEdges, freshUsers);
                            const syncedNodes = updateSnapshotSurplus(syncedKpi, savedEdges, surplusRes.data || []);
                            setNodes(syncedNodes);
                            setEdges(savedEdges);
                            setIsViewingSaved(true);
                            setIsUnsavedWarning(false);
                        })
                        .catch(err => {
                            console.error('Lỗi đồng bộ KPI/bài dư trên snapshot:', err);
                            showToast('error', 'Không đồng bộ được KPI hoặc bài dư; đang giữ dữ liệu bản lưu.');
                            setNodes(savedNodes);
                            setEdges(savedEdges);
                            setIsViewingSaved(true);
                            setIsUnsavedWarning(false);
                        })
                        .finally(() => setLoading(false));
                    return;
                }

                setIsUnsavedWarning(false);
                setIsViewingSaved(false);

                // 🚀 LẤY DỮ LIỆU ĐỒNG BỘ: Users, Channels, và Bảng Bài Dư Kênh Mới
                Promise.all([
                    fetch("/api/teams").then(res => res.ok ? res.json() : []),
                    fetch("/api/departments").then(res => res.ok ? res.json() : []),
                    fetch(`/api/users/org-chart?year=${selectedYear}&month=${selectedMonth}&week=${selectedWeek}`).then(async res => {
                        if (!res.ok) return [];
                        const data = await res.json();
                        return data.filter((u: any) => u.isActive === true);
                    }),
                    fetch("/api/channels").then(async res => {
                        if (!res.ok) return [];
                        const data = await res.json();
                        return data.filter((c: any) => c.status !== "DUNG_HOAT_DONG" && c.status !== "BAY_KENH");
                    }),
                    fetch(`/api/surplus/channel?year=${selectedYear}&month=${selectedMonth}&week=${selectedWeek}`).then(res => res.ok ? res.json() : { data: [] })
                ]).then(async ([teamsData, deptsData, usersData, channelsData, surplusRes]) => {

                    const channelSurpluses = surplusRes.data || [];

                    // HÀM TIỆN ÍCH GOM NHÓM BÀI DƯ THEO PHÚT
                    const aggregateSurplus = (surplusArray: any[]) => {
                        const durCount: Record<number, number> = {};
                        (surplusArray || []).forEach((s: any) => {
                            const d = Number(s.duration) || 0;
                            durCount[d] = (durCount[d] || 0) + (Number(s.count) || 0);
                        });
                        return Object.entries(durCount)
                            .map(([dur, count]) => ({ duration: Number(dur), count: count as number }))
                            .filter(x => x.count >= 0) // 🚀 ĐÃ SỬA: Cho phép số 0 đi qua
                            .sort((a, b) => b.duration - a.duration);
                    };

                    const initialNodes: any[] = [];
                    const initialEdges: any[] = [];

                    const validDeptIds = new Set(deptsData.map((d: any) => d.id));
                    const validTeamIds = new Set(teamsData.map((t: any) => t.id));

                    const bgdUsers = usersData.filter((u: any) => u.role === "BAN_GIAM_DOC");
                    const bgdTeamIds = bgdUsers.map((u: any) => u.teamId).filter(Boolean);
                    const bgdDeptIds = bgdTeamIds.map((tid: string) => teamsData.find((t: any) => t.id === tid)?.departmentId).filter(Boolean);

                    const rootId = "root_bgd";
                    initialNodes.push({
                        id: rootId, type: 'custom', position: { x: 0, y: 0 },
                        data: { label: "SANO MEDIA", role: "Sơ đồ tổ chức", isSystemNode: true, targetPosition: 'top' }
                    });

                    bgdUsers.forEach((user: any) => {
                        const userNodeId = `user_${user.id}`;
                        initialNodes.push({
                            id: userNodeId, type: 'custom', position: { x: 0, y: 0 },
                            data: {
                                label: user.fullName, role: user.role === "ADMIN" ? "Giám Đốc" : "Phó Giám Đốc",
                                fullUserObj: user, targetPosition: 'top'
                            }
                        });
                        initialEdges.push({ id: `e_${rootId}-${userNodeId}`, source: rootId, target: userNodeId, type: 'straight', animated: true });
                    });

                    deptsData.filter((d: any) => !bgdDeptIds.includes(d.id)).forEach((dept: any) => {
                        const deptNodeId = `dept_${dept.id}`;
                        initialNodes.push({
                            id: deptNodeId, type: 'custom', position: { x: 0, y: 0 },
                            data: { label: dept.name, role: "Phòng Ban", isSystemNode: true, desc: dept.description, targetPosition: 'top' }
                        });
                        initialEdges.push({ id: `e_${rootId}-${deptNodeId}`, source: rootId, target: deptNodeId, type: 'straight' });
                    });

                    teamsData.filter((t: any) => !bgdTeamIds.includes(t.id)).forEach((team: any) => {
                        const teamNodeId = `team_${team.id}`;
                        const parentId = team.departmentId && validDeptIds.has(team.departmentId) && !bgdDeptIds.includes(team.departmentId) ? `dept_${team.departmentId}` : rootId;
                        initialNodes.push({
                            id: teamNodeId, type: 'custom', position: { x: 0, y: 0 },
                            data: { label: team.name, role: "Team", isSystemNode: true, desc: team.description, targetPosition: 'top' }
                        });
                        initialEdges.push({ id: `e_${parentId}-${teamNodeId}`, source: parentId, target: teamNodeId, type: 'straight' });
                    });

                    const noTeamId = "no_team";
                    /* initialNodes.push({
                        id: noTeamId, type: 'custom', position: { x: 0, y: 0 },
                        data: { label: "Chưa phân bổ (No Team)", role: "Phòng Ban", isSystemNode: true, desc: "Nhân sự & Kênh chưa được gắn vào Team cụ thể.", targetPosition: 'top' }
                    }); */
                    initialEdges.push({ id: `e_${rootId}-${noTeamId}`, source: rootId, target: noTeamId, type: 'straight', animated: true });

                    const groupedUsers: Record<string, any[]> = {};
                    const groupedChannels: Record<string, any[]> = {};

                    channelsData.forEach((channel: any) => {
                        const pId = channel.teamId && validTeamIds.has(channel.teamId) && !bgdTeamIds.includes(channel.teamId) ? `team_${channel.teamId}` : noTeamId;
                        if (!groupedChannels[pId]) groupedChannels[pId] = [];
                        groupedChannels[pId].push(channel);
                    });

                    usersData.filter((u: any) => u.role !== "BAN_GIAM_DOC" && u.role !== "ADMIN").forEach((user: any) => {
                        let pId = user.teamId && validTeamIds.has(user.teamId) && !bgdTeamIds.includes(user.teamId) ? `team_${user.teamId}` : noTeamId;
                        if (!groupedUsers[pId]) groupedUsers[pId] = [];
                        groupedUsers[pId].push(user);
                    });

                    const allParentIds = new Set([...Object.keys(groupedUsers), ...Object.keys(groupedChannels)]);

                    allParentIds.forEach(parentId => {
                        const users = groupedUsers[parentId] || [];
                        const channels = groupedChannels[parentId] || [];

                        const leaders = users.filter(u => u.role === 'LEADER');
                        let lastLeaderId = parentId;
                        const defaultLeader = leaders.length > 0 ? leaders[0] : null;

                        leaders.forEach(u => {
                            const uId = `user_${u.id}`;
                            const leaderKPIs = (u.currentWeekStats?.targetDetails || []).filter((td: any) => {
                                return !td.channelId || td.jobCategory === 'LEADER';
                            });

                            initialNodes.push({
                                id: uId, type: 'custom', position: { x: 0, y: 0 },
                                data: {
                                    label: u.fullName, role: u.role,
                                    targetDetails: leaderKPIs,
                                    fullUserObj: u, targetPosition: 'top'
                                }
                            });
                            initialEdges.push({ id: `e_${lastLeaderId}-${uId}`, source: lastLeaderId, target: uId, type: 'straight' });
                            lastLeaderId = uId;
                        });

                        if (channels.length > 0) {
                            const membersByChannel: Record<string, any[]> = {};
                            channels.forEach(c => membersByChannel[c.id] = []);

                            const unassigned: any[] = [];

                            users.forEach(u => {
                                const userChannels = new Set((u.channelMemberships || []).map((uc: any) => uc.channelId));
                                const kpiChannels = new Set((u.currentWeekStats?.targetDetails || []).map((td: any) => td.channelId).filter(Boolean));

                                const allChannelsForUser = new Set([...userChannels, ...kpiChannels]);

                                let assignedToAtLeastOne = false;
                                allChannelsForUser.forEach((cId: any) => {
                                    if (membersByChannel[cId]) {
                                        const ucs = (u.channelMemberships || []).filter((x: any) => x.channelId === cId);
                                        if (ucs.length > 0) {
                                            ucs.forEach((uc: any) => {
                                                membersByChannel[cId].push({ ...u, roleOnChannel: uc.roleOnChannel });
                                            });
                                        } else {
                                            membersByChannel[cId].push({ ...u, roleOnChannel: null });
                                        }
                                        assignedToAtLeastOne = true;
                                    }
                                });

                                if (!assignedToAtLeastOne && u.role !== 'LEADER') {
                                    unassigned.push(u);
                                }
                            });

                            const channelsByQlk = new Map<string, any[]>();
                            const qlkUsers = new Map<string, any>();
                            const channelsWithoutQlk: any[] = [];

                            channels.forEach(c => {
                                const cMembers = membersByChannel[c.id] || [];
                                let qlk = cMembers.find(u => {
                                    const r = String(u.roleOnChannel || u.role).toUpperCase();
                                    return ['PUBLISHER', 'PUBLISH', 'CHANNEL_MANAGER', 'QUAN_LY', 'QUẢN LÝ', 'QUẢN LÝ KÊNH'].includes(r);
                                });

                                if (!qlk && defaultLeader) {
                                    qlk = defaultLeader;
                                }

                                if (qlk) {
                                    if (!channelsByQlk.has(qlk.id)) {
                                        channelsByQlk.set(qlk.id, []);
                                        qlkUsers.set(qlk.id, qlk);
                                    }
                                    channelsByQlk.get(qlk.id)!.push(c);
                                } else {
                                    channelsWithoutQlk.push(c);
                                }
                            });

                            const processChannelMembers = (c: any, cNodeId: string, excludeUserId: string | null) => {
                                let lastNodeId = cNodeId;
                                const roleGroups: Record<string, any[]> = {};

                                const cMembers = membersByChannel[c.id] || [];
                                cMembers.forEach(u => {
                                    const rolesForUser = new Set<string>();

                                    if (u.roleOnChannel) {
                                        rolesForUser.add(normalizeGroupRole(u.roleOnChannel));
                                    }

                                    const userTargets = u.currentWeekStats?.targetDetails || [];
                                    userTargets.filter((td: any) => td.channelId === c.id).forEach((td: any) => {
                                        if (td.jobCategory) rolesForUser.add(normalizeGroupRole(td.jobCategory));
                                    });

                                    if (rolesForUser.size === 0) {
                                        rolesForUser.add(normalizeGroupRole(u.role || 'UNKNOWN'));
                                    }

                                    if (u.id === excludeUserId) {
                                        rolesForUser.delete('PUBLISHER');
                                    }

                                    rolesForUser.forEach(role => {
                                        if (role === 'PUBLISHER') return;

                                        if (!roleGroups[role]) roleGroups[role] = [];
                                        if (!roleGroups[role].find(x => x.id === u.id)) {
                                            roleGroups[role].push(u);
                                        }
                                    });
                                });

                                const roleOrder = ['EDITOR', 'ANIMATOR', 'CONTENT'];
        
                                const sortedRoles = Object.keys(roleGroups).sort((a, b) => {
                                    const rankA = roleOrder.indexOf(a);
                                    const rankB = roleOrder.indexOf(b);
                                    return (rankA === -1 ? 99 : rankA) - (rankB === -1 ? 99 : rankB);
                                });
        
                                sortedRoles.forEach(role => {
                                    const groupUsers = roleGroups[role];
                                    const uId = `group_${c.id}_${role}`;
        
                                    const groupedData = groupUsers.map(u => {
                                        const userAllTargets = u.currentWeekStats?.targetDetails || [];
                                        const filteredTargets = userAllTargets.filter((td: any) => {
                                            if (td.channelId && td.channelId !== c.id) return false;
                                            const tdJob = normalizeGroupRole(td.jobCategory || td.job || 'CONTENT');
                                            return tdJob === role;
                                        });
        
                                        return {
                                            id: u.id, fullName: u.fullName,
                                            targetDetails: filteredTargets,
                                            fullUserObj: u
                                        };
                                    });
        
                                    const finalGroupedData = groupedData.filter(u => u.targetDetails.length > 0 || u.id !== excludeUserId);
        
                                    // 🚀 ĐỔ SỐ DƯ TỪ BẢNG MỚI VÀO TỪNG NHÓM (KHÔNG GỘP KHÂU NỮA)
                                    const cSurplus = channelSurpluses.find((s: any) => s.channelId === c.id);
                                    let rawNodeSurplus: any[] = [];
                                    if (cSurplus && cSurplus.details) {
                                        rawNodeSurplus = cSurplus.details.filter((d: any) => normalizeGroupRole(d.jobCategory) === role);
                                    }
                                    const nodeSurplusAggregated = aggregateSurplus(rawNodeSurplus);

                                    if (finalGroupedData.length > 0 || nodeSurplusAggregated.length > 0) {
                                        initialNodes.push({
                                            id: uId, type: 'custom', position: { x: 0, y: 0 },
                                            data: { isGroup: true, role: role, users: finalGroupedData, channelName: c.name, targetPosition: 'top', nodeSurplus: nodeSurplusAggregated }
                                        });
                                        initialEdges.push({ id: `e_${lastNodeId}-${uId}`, source: lastNodeId, target: uId, type: 'straight' });
                                        lastNodeId = uId; 
                                    }
                                });
                            };

                            qlkUsers.forEach((qlk, qlkId) => {
                                const qlkNodeId = `qlk_${qlkId}_team_${parentId}`;
                                const qlkTargets = qlk.currentWeekStats?.targetDetails || [];

                                // 🚀 ĐỔ SỐ DƯ TỪ BẢNG MỚI CHO QUẢN LÝ KÊNH
                                const qlkChannelsArr = channelsByQlk.get(qlkId) || [];
                                let qlkSurplusList: any[] = [];
                                qlkChannelsArr.forEach((c: any) => {
                                    const cSurplus = channelSurpluses.find((s: any) => s.channelId === c.id);
                                    if (cSurplus && cSurplus.details) {
                                        const pubSurplus = cSurplus.details.filter((d: any) => d.jobCategory === 'PUBLISHER');
                                        qlkSurplusList = [...qlkSurplusList, ...pubSurplus];
                                    }
                                });

                                initialNodes.push({
                                    id: qlkNodeId, type: 'custom', position: { x: 0, y: 0 },
                                    data: {
                                        label: qlk.fullName, role: 'PUBLISHER',
                                        targetDetails: [],
                                        nodeSurplus: aggregateSurplus(qlkSurplusList),
                                        fullUserObj: qlk, targetPosition: 'top'
                                    }
                                });
                                initialEdges.push({ id: `e_${lastLeaderId}-${qlkNodeId}`, source: lastLeaderId, target: qlkNodeId, type: 'straight' });

                                const qlkChannels = channelsByQlk.get(qlkId) || [];
                                qlkChannels.forEach(c => {
                                    const cId = `channel_${c.id}`;
                                    const channelKpis = qlkTargets.filter((td: any) => {
                                        if (td.channelId !== c.id) return false;
                                        const job = normalizeGroupRole(td.jobCategory || '');
                                        return job === 'PUBLISHER' || job === 'UNKNOWN';
                                    });

                                    initialNodes.push({
                                        id: cId, type: 'custom', position: { x: 0, y: 0 },
                                        data: {
                                            label: c.name, role: "Kênh", targetDetails: channelKpis,
                                            isSystemNode: false, fullChannelObj: c, targetPosition: 'top'
                                        }
                                    });
                                    initialEdges.push({ id: `e_${qlkNodeId}-${cId}`, source: qlkNodeId, target: cId, type: 'straight' });

                                    processChannelMembers(c, cId, qlkId);
                                });
                            });

                            channelsWithoutQlk.forEach(c => {
                                const cId = `channel_${c.id}`;
                                initialNodes.push({
                                    id: cId, type: 'custom', position: { x: 0, y: 0 },
                                    data: {
                                        label: c.name, role: "Kênh",
                                        isSystemNode: false, fullChannelObj: c, targetPosition: 'top'
                                    }
                                });
                                initialEdges.push({ id: `e_${lastLeaderId}-${cId}`, source: lastLeaderId, target: cId, type: 'straight' });

                                processChannelMembers(c, cId, null);
                            });

                            let lastUnassignedId = lastLeaderId;
                            unassigned.forEach(u => {
                                const uId = `user_unassigned_${u.id}`;
                                initialNodes.push({
                                    id: uId, type: 'custom', position: { x: 0, y: 0 },
                                    data: {
                                        label: u.fullName, role: u.role,
                                        targetDetails: u.currentWeekStats?.targetDetails || [],
                                        fullUserObj: u, targetPosition: 'top'
                                    }
                                });
                                initialEdges.push({ id: `e_${lastUnassignedId}-${uId}`, source: lastUnassignedId, target: uId, type: 'straight' });
                                lastUnassignedId = uId;
                            });

                        } else {
                            const members = users.filter(u => u.role !== 'LEADER');
                            let lastNodeId = lastLeaderId;
                            members.forEach(u => {
                                const uId = `user_${u.id}`;
                                initialNodes.push({
                                    id: uId, type: 'custom', position: { x: 0, y: 0 },
                                    data: {
                                        label: u.fullName, role: u.role,
                                        targetDetails: u.currentWeekStats?.targetDetails || [],
                                        fullUserObj: u, targetPosition: 'top'
                                    }
                                });
                                initialEdges.push({ id: `e_${lastNodeId}-${uId}`, source: lastNodeId, target: uId, type: 'straight' });
                                lastNodeId = uId;
                            });
                        }
                    });

                    const { nodes: finalNodes, edges: finalEdges } = getLayoutedElements(initialNodes, initialEdges, 'TB');

                    setNodes(finalNodes);
                    setEdges(finalEdges);
                    setLoading(false);

                    if (autoSave) {
                        fetch("/api/org-chart/save", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                                year: selectedYear,
                                month: selectedMonth,
                                week: selectedWeek,
                                chartData: { nodes: finalNodes, edges: finalEdges }
                            })
                        }).then(res => {
                            if (res.ok) {
                                setIsViewingSaved(true);
                                setIsUnsavedWarning(false);
                            }
                        });
                    }

                }).catch((err) => {
                    console.error(err);
                    showToast("error", "Lỗi tải dữ liệu Sơ đồ");
                    setLoading(false);
                });
            })
            .catch(err => {
                console.error("Lỗi lấy dữ liệu bản lưu trữ:", err);
                setLoading(false);
            });

    }, [selectedYear, selectedMonth, selectedWeek, setNodes, setEdges]);

    useEffect(() => {
        fetchOrgChartData(false);
    }, [fetchOrgChartData]);

    // Đồng bộ KPI định kỳ khi đang xem snapshot, KHÔNG dựng lại bố cục hay ghi đè bản lưu.
    // Lấy lại dữ liệu sau mỗi 60 giây, đồng thời trang tự làm mới khi người dùng quay lại tab.
    useEffect(() => {
        if (!isViewingSaved || !selectedMonth || !selectedWeek || loading) return;
        let cancelled = false;
        let inFlight = false;

        const refreshKpiOnly = async () => {
            if (inFlight || document.visibilityState !== 'visible') return;
            inFlight = true;
            try {
                const res = await fetch(
                    `/api/users/org-chart?year=${selectedYear}&month=${selectedMonth}&week=${selectedWeek}`,
                    { cache: 'no-store' }
                );
                if (!res.ok) throw new Error('Không lấy được KPI mới nhất');
                const freshUsers = await res.json();
                if (!Array.isArray(freshUsers)) throw new Error('KPI trả về sai định dạng');
                if (!cancelled) {
                    setNodes(currentNodes => updateSnapshotKpi(currentNodes, edges, freshUsers));
                }
            } catch (error) {
                // Giữ nguyên KPI đang xem nếu mất kết nối, tránh xoá dữ liệu trên Node.
                console.error('Không đồng bộ được KPI tự động:', error);
            } finally {
                inFlight = false;
            }
        };

        const handleVisibility = () => {
            if (document.visibilityState === 'visible') void refreshKpiOnly();
        };
        const intervalId = window.setInterval(() => void refreshKpiOnly(), 60_000);
        document.addEventListener('visibilitychange', handleVisibility);
        return () => {
            cancelled = true;
            window.clearInterval(intervalId);
            document.removeEventListener('visibilitychange', handleVisibility);
        };
    }, [isViewingSaved, selectedYear, selectedMonth, selectedWeek, loading, setNodes, edges]);

    // Khi Drawer đang mở, thông tin KPI phải bám theo Node vừa được đồng bộ.
    useEffect(() => {
        if (!isDrawerOpen) return;
        setSelectedNodeData((previous: any) => {
            if (!previous?.nodeId) return previous;
            const match = nodes.find((n: any) => n.id === previous.nodeId);
            return match?.data && match.data !== previous.__sourceData
                ? { ...previous, ...match.data, __sourceData: match.data }
                : previous;
        });
    }, [nodes, isDrawerOpen]);


    const handleSaveChart = async () => {
        if (!nodes.length || !edges.length) {
            showToast("error", "Sơ đồ đang trống, không thể lưu.");
            return;
        }

        setIsSaving(true);
        try {
            const res = await fetch("/api/org-chart/save", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    year: selectedYear,
                    month: selectedMonth,
                    week: selectedWeek,
                    chartData: { nodes, edges }
                })
            });

            if (res.ok) {
                setIsViewingSaved(true);
                setIsUnsavedWarning(false);
                showToast("success", "Đã lưu bản chụp sơ đồ tuần này thành công!");
            } else {
                showToast("error", "Lưu thất bại. Vui lòng thử lại!");
            }
        } catch (error) {
            console.error(error);
            showToast("error", "Lỗi khi lưu sơ đồ.");
        } finally {
            setIsSaving(false);
        }
    };

    const onConnect = useCallback((params: any) => setEdges((eds) => addEdge(params, eds)), [setEdges]);

    return (
        <PermissionGuard moduleId="MENU_ORG_CHART">
            <div className="h-full w-full flex flex-col animate-fade-in bg-white relative overflow-hidden">
                <div className="px-5 py-3 md:px-6 md:py-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 shrink-0 bg-white border-b border-slate-200 z-10 shadow-sm">
                    <div>
                        <h1 className="text-lg md:text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
                            <Network className="text-red-600 w-5 h-5 md:w-6 md:h-6" />
                            Sơ Đồ <span className="text-red-600">Tổ Chức</span>
                        </h1>
                        <p className="text-[10px] md:text-xs text-slate-500 font-medium mt-0.5">Dùng 2 ngón tay hoặc con lăn chuột để Zoom. Kéo thả vùng trống để di chuyển.</p>
                    </div>

                    <div className="flex items-center gap-3 w-full sm:w-auto flex-wrap sm:flex-nowrap">
                        <div className="bg-slate-100 border border-slate-200 px-2 py-1.5 rounded-lg flex items-center gap-2 shadow-sm flex-1 sm:flex-none">
                            <CalendarDays size={16} className="text-slate-400 ml-1" />
                            <select
                                value={selectedMonth}
                                onChange={(e) => {
                                    setSelectedMonth(Number(e.target.value));
                                    setSelectedWeek(1);
                                }}
                                className="bg-transparent font-bold text-slate-700 text-[11px] md:text-xs outline-none cursor-pointer hover:text-red-600 transition-colors"
                            >
                                {[...Array(12)].map((_, i) => (
                                    <option key={i + 1} value={i + 1}>Tháng {i + 1}</option>
                                ))}
                            </select>

                            <span className="text-slate-300 font-medium">/</span>

                            <select
                                value={selectedWeek}
                                onChange={(e) => setSelectedWeek(Number(e.target.value))}
                                className="bg-transparent font-bold text-slate-700 text-[11px] md:text-xs outline-none cursor-pointer hover:text-red-600 transition-colors pr-1"
                            >
                                {getAvailableWeeks(selectedYear, selectedMonth).map((w) => (
                                    <option key={w} value={w}>Tuần {w}</option>
                                ))}
                            </select>

                            {selectedYear && selectedMonth && selectedWeek && (
                                <span className="text-[11px] md:text-xs font-bold text-slate-500 whitespace-nowrap ml-1 border-l border-slate-200 pl-2 hidden md:block">
                                    {getWeekDateRange(selectedYear, selectedMonth, selectedWeek)}
                                </span>
                            )}
                        </div>

                        {isCurrentWeek ? (
                            <span className="bg-blue-100 text-blue-800 border border-blue-200 px-2.5 py-1.5 rounded-lg text-[10px] md:text-xs font-black uppercase tracking-widest shadow-sm flex items-center whitespace-nowrap h-[34px]">
                                Đang cập nhật trực tiếp (Live)
                            </span>
                        ) : isViewingSaved ? (
                            <span className="bg-emerald-100 text-emerald-800 border border-emerald-200 px-2.5 py-1.5 rounded-lg text-[10px] md:text-xs font-black uppercase tracking-widest shadow-sm flex items-center whitespace-nowrap h-[34px]">
                                Đã lưu bản chụp
                            </span>
                        ) : isUnsavedWarning ? (
                            <span className="bg-rose-100 text-rose-800 border border-rose-200 px-2.5 py-1.5 rounded-lg text-[10px] md:text-xs font-black uppercase tracking-widest shadow-sm flex items-center gap-1.5 whitespace-nowrap h-[34px]">
                                <AlertCircle size={14} /> Sơ đồ chưa được lưu
                            </span>
                        ) : (
                            <span className="bg-amber-100 text-amber-800 border border-amber-200 px-2.5 py-1.5 rounded-lg text-[10px] md:text-xs font-black uppercase tracking-widest shadow-sm flex items-center gap-1.5 whitespace-nowrap h-[34px]">
                                <AlertCircle size={14} /> Chưa lưu bản chụp
                            </span>
                        )}

                        {!isUnsavedWarning && (
                            <button
                                onClick={() => fetchOrgChartData(false)}
                                disabled={loading || isSaving}
                                className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 h-[34px] rounded-lg font-bold text-xs disabled:opacity-50"
                                title="Lấy mới KPI và bài dư từ database, giữ nguyên vị trí sơ đồ"
                            >
                                Cập nhật KPI & bài dư
                            </button>
                        )}

                        <button
                            onClick={() => {
                                if (isUnsavedWarning) {
                                    fetchOrgChartData(true);
                                } else {
                                    handleSaveChart();
                                }
                            }}
                            disabled={loading || isSaving}
                            className="bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 h-[34px] rounded-lg flex items-center justify-center gap-1.5 shadow-sm font-bold text-xs md:text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                        >
                            {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                            {isUnsavedWarning ? "Tạo & Hiển thị sơ đồ ngay" : "Lưu Sơ Đồ"}
                        </button>
                    </div>
                </div>

                <div className="flex-1 w-full h-full bg-slate-50 relative z-0">
                    {loading ? (
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 font-medium gap-3 bg-white/50 backdrop-blur-sm z-20">
                            <Loader2 size={28} className="animate-spin text-red-500" />
                            <span className="text-sm">Đang tải dữ liệu sơ đồ...</span>
                        </div>
                    ) : isUnsavedWarning ? (
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 font-medium gap-4 bg-white z-20">
                            <div className="w-16 h-16 rounded-full bg-rose-50 border border-rose-100 flex items-center justify-center text-rose-600 shadow-sm">
                                <AlertCircle size={32} />
                            </div>
                            <div className="text-center">
                                <h2 className="text-lg font-black text-slate-800">Sơ đồ tuần {selectedWeek} tháng {selectedMonth} chưa được lưu</h2>
                                <p className="text-xs text-slate-400 mt-1">Hệ thống chưa ghi nhận bản chụp cấu trúc nhân sự cho tuần này.</p>
                            </div>
                            <button
                                onClick={() => fetchOrgChartData(true)}
                                className="bg-red-600 hover:bg-red-700 text-white px-5 py-2.5 rounded-xl font-bold text-sm shadow-md transition-all active:scale-95"
                            >
                                Tạo & Hiển thị sơ đồ ngay
                            </button>
                        </div>
                    ) : (
                        <ReactFlow
                            nodesDraggable={true}
                            nodes={nodes}
                            edges={edges}
                            onNodesChange={onNodesChange}
                            onEdgesChange={onEdgesChange}
                            onConnect={onConnect}
                            nodeTypes={nodeTypes}
                            fitView
                            fitViewOptions={{ padding: 0.15, minZoom: 0.1, maxZoom: 1.2 }}
                            attributionPosition="bottom-right"
                            className="bg-transparent"
                            onNodeClick={onNodeClick}
                        >
                            <Background color="#cbd5e1" gap={20} size={1} />
                            <Controls className="!bg-white !shadow-md !border-slate-200 !rounded-xl overflow-hidden hidden sm:flex" showInteractive={false} />
                            <MiniMap className="!bg-white !border-slate-200 !rounded-xl !shadow-md hidden md:block" />
                        </ReactFlow>
                    )}
                </div>

                <OrgNodeDrawer
                    isOpen={isDrawerOpen}
                    onClose={() => setIsDrawerOpen(false)}
                    nodeData={selectedNodeData}
                    year={selectedYear}
                    month={selectedMonth}
                    week={selectedWeek}
                    onRefresh={() => fetchOrgChartData(false)}
                />
            </div>
        </PermissionGuard>
    );
}