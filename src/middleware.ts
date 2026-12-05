import { withAuth } from "next-auth/middleware";
import { NextRequest, NextResponse, userAgent } from "next/server";

// Giữ nguyên mã quyền của hệ thống Sano WS.
const routePermissions: Record<string, string> = {
    "/": "MENU_DASHBOARD",
    "/tasks": "MENU_TASKS",
    "/kpi": "MENU_KPI",
    "/requests": "MENU_REQUESTS",
    "/teams": "MENU_TEAMS",
    "/users": "MENU_USERS",
    "/org-chart": "MENU_ORG_CHART",
    "/daily-report": "MENU_DAILY_REPORT",
    "/analytics": "MENU_ANALYTICS",
    "/projects": "MENU_PROJECTS",

    // Mobile dùng chung phân quyền với module PC.
    "/mobile/tasks": "MENU_TASKS",
    "/mobile/requests": "MENU_REQUESTS",
    "/mobile/kpi": "MENU_KPI",
};

const mobileRouteMap: Record<string, string> = {
    "/tasks": "/mobile/tasks",
    "/requests": "/mobile/requests",
    "/kpi": "/mobile/kpi",
};

// Khớp chính xác segment: /tasks và /tasks/123, không khớp /tasks-other.
const isRouteOrChild = (pathname: string, route: string) =>
    pathname === route || pathname.startsWith(`${route}/`);

const redirectKeepingQuery = (req: NextRequest, pathname: string) => {
    const url = req.nextUrl.clone();
    url.pathname = pathname;
    return NextResponse.redirect(url);
};

export default withAuth(
    function middleware(req) {
        const { pathname } = req.nextUrl;
        const token = req.nextauth.token;
        const userPermissions = Array.isArray(token?.permissions)
            ? (token.permissions as string[])
            : [];

        // Giữ nguyên: chỉ ADMIN được vào phân quyền và cài đặt.
        if (isRouteOrChild(pathname, "/permissions") || isRouteOrChild(pathname, "/settings")) {
            if (token?.role !== "ADMIN") {
                return redirectKeepingQuery(req, "/");
            }
        }

        // Mobile được nhận diện theo User-Agent; tablet mặc định dùng giao diện PC.
        const isMobile = userAgent(req).device.type === "mobile";

        // Không buộc MENU_DASHBOARD cho trang landing mobile:
        // nhân sự có quyền Task/KPI/Đơn từ vẫn vào được /mobile.
        if (isMobile && pathname === "/") {
            return redirectKeepingQuery(req, "/mobile");
        }

        // Fallback cho đăng nhập cũ, bookmark hoặc chuyển hướng sau đăng nhập.
        // /dashboard không phải route gốc (dashboard nằm ở / trên một số dự án).
        if (isMobile && (pathname === "/dashboard" || pathname === "/dashboard/")) {
            return redirectKeepingQuery(req, "/mobile");
        }

        // Đổi link PC -> mobile mà vẫn giữ path con và query string.
        // VD /tasks/123?tab=edit -> /mobile/tasks/123?tab=edit
        if (isMobile && !isRouteOrChild(pathname, "/mobile")) {
            for (const [desktopRoot, mobileRoot] of Object.entries(mobileRouteMap)) {
                if (isRouteOrChild(pathname, desktopRoot)) {
                    const suffix = pathname.slice(desktopRoot.length);
                    return redirectKeepingQuery(req, mobileRoot + suffix);
                }
            }
        }

        // Ngăn các route /mobile lạ đi qua mà không có kiểm tra quyền.
        if (isRouteOrChild(pathname, "/mobile")) {
            if (pathname === "/mobile" || pathname === "/mobile/") {
                return NextResponse.next();
            }
            const allowedMobileModule = ["/mobile/tasks", "/mobile/requests", "/mobile/kpi"]
                .find(root => isRouteOrChild(pathname, root));
            if (!allowedMobileModule) {
                return redirectKeepingQuery(req, "/mobile");
            }
        }

        // Kiểm tra quyền sau điều hướng: route mobile và PC dùng chung MENU_*.
        const matchedRoute = Object.keys(routePermissions)
            .filter(route => route === "/" ? pathname === "/" : isRouteOrChild(pathname, route))
            .sort((a, b) => b.length - a.length)[0];

        if (matchedRoute) {
            const requiredModuleId = routePermissions[matchedRoute];
            if (!userPermissions.includes(requiredModuleId)) {
                if (pathname === "/") {
                    return redirectKeepingQuery(req, "/login");
                }
                return redirectKeepingQuery(req, "/unauthorized");
            }
        }

        return NextResponse.next();
    },
    {
        callbacks: { authorized: ({ token }) => !!token },
        pages: { signIn: "/login" },
    }
);

export const config = {
    matcher: ["/((?!api|_next/static|_next/image|favicon.ico|images|login).*)"],
};
