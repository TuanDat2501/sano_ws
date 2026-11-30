import { Handle, Position } from "reactflow";

const translateRole = (role: string) => {
    if (!role) return "";
    const r = String(role).toUpperCase();
    switch (r) {
        case 'LEADER': return 'Leader';
        case 'PUBLISH':
        case 'PUBLISHER':
        case 'QUAN_LY':
        case 'QUẢN LÝ':
        case 'CHANNEL_MANAGER': return 'Quản lý kênh';
        case 'CONTENT': return 'Content';
        case 'KE_TOAN': return 'Kế toán';
        case 'EDIT':
        case 'EDITOR': return 'Editor';
        case 'ANIMATOR':
        case 'ANIMATION': return 'Chuyển Động';
        case 'KÊNH': return ''; 
        default: return role;
    }
};

const getBgColor = (role: string) => {
    const r = String(role).toUpperCase();
    if (r === 'KÊNH') return 'bg-[#7ae2e2]'; 
    if (r.includes('PUBLISH') || r.includes('MANAGER') || r.includes('QUẢN LÝ') || r.includes('QUAN_LY')) return 'bg-[#fae14f]'; 
    if (r.includes('EDIT')) return 'bg-[#eed7f8]'; 
    if (r.includes('CONTENT')) return 'bg-[#fbf9b9]'; 
    if (r.includes('ANIMAT')) return 'bg-[#ffe4b5]'; 
    if (r === 'LEADER') return 'bg-[#facc15]'; 
    if (r === 'SƠ ĐỒ TỔ CHỨC') return 'bg-[#fca5a5]';
    return 'bg-slate-100';
};

// KPI 0 chỉ là giá trị hiển thị ở sơ đồ; không tạo bản ghi trong database.
// Chỉ Node Kênh và các nhóm khâu bên dưới Kênh mới được sinh mặc định.
const getDisplayKpiStrings = (details: unknown, fallbackZero: boolean): string[] => {
    const rows = Array.isArray(details) ? details : [];
    const strings = rows
        .filter((td: any) => td && td.targetCount !== null && td.targetCount !== undefined && td.targetCount !== '' && Number.isFinite(Number(td.targetCount)) && Number(td.targetCount) >= 0)
        .map((td: any) => `KPI: ${Number(td.targetCount)} bài ${Number(td.duration) || 0} phút${td.isRework ? ' (sửa)' : ''}`);
    return strings.length > 0 ? strings : (fallbackZero ? ['KPI: 0 bài'] : []);
};

export default function CustomNode({ data }: { data: any }) {
    const targetPos = data.targetPosition === 'left' ? Position.Left : Position.Top;
    const bgColor = getBgColor(data.role);

    // ==========================================
    // 1. NODE NHÓM (Gộp nhiều nhân sự cùng Khâu)
    // ==========================================
    if (data.isGroup) {
        const roleName = translateRole(data.role);
        return (
            <div className={`relative px-4 py-3 rounded-xl border border-slate-800 shadow-sm w-[220px] md:w-[240px] ${bgColor} font-bold text-center`}>
                <Handle type="target" position={targetPos} className="!w-0 !h-0 !border-0 !bg-transparent opacity-0" />
                
                <div className="text-[15px] md:text-[16px] text-black leading-tight mb-2">
                    {roleName}
                </div>

                {data.users.map((u: any, idx: number) => {
                    const kpiStrings = getDisplayKpiStrings(u.targetDetails, true);

                    return (
                        <div key={idx} className="mb-2 last:mb-0">
                            <div className="text-[14px] md:text-[15px] text-black leading-tight">
                                {u.fullName}
                            </div>
                            {kpiStrings.map((str, i) => (
                                <div key={i} className="text-[13px] md:text-[14px] text-red-600 leading-tight">
                                    {str}
                                </div>
                            ))}
                        </div>
                    );
                })}

                {/* 🚀 ĐÃ SỬA: Bỏ điều kiện count > 0 đi, chỉ cần có data là in ra */}
                {data.nodeSurplus && data.nodeSurplus.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-slate-800/20 flex flex-col items-center justify-center gap-0.5">
                        {data.nodeSurplus.map((s: any, i: number) => (
                            <div key={i} className="text-[13px] md:text-[14px] text-red-600 font-black">
                                Dư: {s.count} bài {s.duration ? s.duration + ' phút' : ''}
                            </div>
                        ))}
                    </div>
                )}

                <Handle type="source" position={Position.Bottom} className="!w-0 !h-0 !border-0 !bg-transparent opacity-0" />
            </div>
        );
    }

    // ==========================================
    // 2. NODE ĐƠN LẺ
    // ==========================================
    const roleName = translateRole(data.role);
    // Chỉ hiển thị KPI từ Node Kênh trở xuống; QLK, Leader, HR và BGĐ không hiện KPI.
    const isChannel = String(data.role || '').trim().toUpperCase() === 'KÊNH';
    const kpiStrings = isChannel ? getDisplayKpiStrings(data.targetDetails, true) : [];

    return (
        <div className={`relative px-4 py-3 rounded-xl border border-slate-800 shadow-sm w-[220px] md:w-[240px] ${bgColor} font-bold text-center`}>
            <Handle type="target" position={targetPos} className="!w-0 !h-0 !border-0 !bg-transparent opacity-0" />
            
            {roleName && data.role !== 'Kênh' && (
                <div className="text-[15px] md:text-[16px] text-black leading-tight mb-1">
                    {roleName}
                </div>
            )}
            
            <div className="text-[15px] md:text-[16px] text-black leading-tight mt-0.5">
                {data.label}
            </div>

            {kpiStrings.map((str, idx) => (
                <div key={idx} className="text-[13px] md:text-[14px] text-red-600 leading-tight mt-0.5">
                    {str}
                </div>
            ))}

            {data.nodeSurplus && data.nodeSurplus.length > 0 && data.role !== 'Kênh' && data.role !== 'Phòng Ban' && data.role !== 'Team' && data.role !== 'Sơ đồ tổ chức' && (
                <div className="mt-2 pt-2 border-t border-slate-800/20 flex flex-col items-center justify-center gap-0.5">
                    {data.nodeSurplus.map((s: any, i: number) => (
                        <div key={i} className="text-[13px] md:text-[14px] text-red-600 font-black">
                            Dư: {s.count} bài {s.duration ? s.duration + ' phút' : ''}
                        </div>
                    ))}
                </div>
            )}

            <Handle type="source" position={Position.Bottom} className="!w-0 !h-0 !border-0 !bg-transparent opacity-0" />
        </div>
    );
}