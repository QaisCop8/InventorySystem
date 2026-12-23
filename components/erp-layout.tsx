"use client";

import { appDir } from "@/lib/i18n"
import React, { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { HorizontalMenu, Sidebar, SIDEBAR_COLLAPSED_WIDTH, SIDEBAR_WIDTH } from "./sidebar";
import { Header } from "./header";
import { MenuThemeProvider, useMenuTheme } from "@/contexts/menu-theme-context";

const ChatWidget = dynamic(() => import("./chat/chat-widget").then((module) => module.ChatWidget), { ssr: false });

interface ERPLayoutProps {
  children: React.ReactNode;
  activeSection: string;
  onSectionChange: (section: string) => void;
}

export function ERPLayout(props: ERPLayoutProps) {
  return (
    <MenuThemeProvider>
      <ERPLayoutInner {...props} />
    </MenuThemeProvider>
  );
}

function ERPLayoutInner({ children, activeSection, onSectionChange }: ERPLayoutProps) {
  // القائمة الأفقية (اختيار كل مستخدم) لسطح المكتب فقط — الجوال/اللوحي يبقى درجاً جانبياً
  const { menuLayout } = useMenuTheme();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [deferredToolsReady, setDeferredToolsReady] = useState(false);

  useEffect(() => {
    const checkMobile = () => {
      // Tablet browsers can report a 1024px or 1280px CSS viewport depending on
      // device scale. Keep the sidebar as a drawer until the layout has desktop room.
      const mobile = window.innerWidth < 1280;
      setIsMobile(mobile);
      setSidebarOpen(!mobile); // open sidebar by default on desktop
    };

    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  // المحتوى يمرّر داخل <main> وحده: أي فيض بسيط (عناصر مخفية/منبثقة) كان يُظهر شريط تمرير المتصفح للصفحة كلها
  // بجانب القائمة (مربع رمادي أعلى الزاوية). يُعاد كما كان عند مغادرة الواجهة (تسجيل الدخول، البوابات...).
  useEffect(() => {
    const root = document.documentElement;
    const previousRoot = root.style.overflow;
    const previousBody = document.body.style.overflow;
    root.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => { root.style.overflow = previousRoot; document.body.style.overflow = previousBody; };
  }, []);

  useEffect(() => {
    const activate = () => setDeferredToolsReady(true);
    const idleCallback = (window as any).requestIdleCallback?.(activate, { timeout: 1200 });
    const timeout = idleCallback == null ? window.setTimeout(activate, 500) : null;
    return () => {
      if (idleCallback != null) (window as any).cancelIdleCallback?.(idleCallback);
      if (timeout != null) window.clearTimeout(timeout);
    };
  }, []);

  const handleSidebarToggle = () => setSidebarOpen(!sidebarOpen);
  const handleOverlayClick = () => isMobile && sidebarOpen && setSidebarOpen(false);

  const handleProfileClick = () => onSectionChange("user-profile");
  const handleSettingsClick = () => onSectionChange("user-settings");
  const horizontal = menuLayout === "horizontal" && !isMobile;
  const sidebarOffset = isMobile || horizontal ? 0 : sidebarOpen ? SIDEBAR_WIDTH : SIDEBAR_COLLAPSED_WIDTH;
  return (
      <div className="fixed inset-0 flex overflow-hidden bg-background" dir={appDir()}>
        {/* Mobile overlay */}
        {isMobile && sidebarOpen && (
          <div
            className="fixed inset-0 bg-black/50 z-40 md:hidden backdrop-blur-sm"
            onClick={handleOverlayClick}
            onTouchStart={handleOverlayClick}
          />
        )}

        {/* Sidebar */}
        {!horizontal && <div
          className={`${
            isMobile
              ? "fixed start-0 top-0 h-full z-50 transform transition-transform duration-300 ease-in-out"
              : "relative"
          } ${isMobile ? (sidebarOpen ? "translate-x-0" : "rtl:translate-x-full ltr:-translate-x-full") : "block"}`}
        >
          <Sidebar
            isOpen={sidebarOpen}
            onToggle={handleSidebarToggle}
            activeSection={activeSection}
            onSectionChange={(section) => {
              onSectionChange(section);
              if (isMobile) setSidebarOpen(false);
            }}
            isMobile={isMobile}
          />
        </div>}

        {/* Main content */}
        <div
          className="min-w-0 flex-1 flex flex-col overflow-hidden transition-all duration-300"
          style={{ marginInlineStart: sidebarOffset }}
        >
          {/* shrink-0: الشريط العلوي لا يُعصَر أبداً (القائمة الأفقية تضيف صفاً تحته) */}
          <div className="shrink-0">
            <Header
              onMenuClick={handleSidebarToggle}
              activeSection={activeSection}
              onProfileClick={handleProfileClick}
              onSettingsClick={handleSettingsClick}
              onSectionChange={onSectionChange}
            />
          </div>
          {horizontal && <HorizontalMenu activeSection={activeSection} onSectionChange={onSectionChange} />}

          <main className="flex min-h-0 flex-1 flex-col overflow-hidden erp-main-content mobile-safe-area">
            <div className="flex min-h-0 flex-1 flex-col overflow-auto md:overflow-hidden p-3 md:p-6 mobile-scroll-container">{children}</div>
          </main>
        </div>

        {deferredToolsReady && <ChatWidget />}
      </div>
  );
}
