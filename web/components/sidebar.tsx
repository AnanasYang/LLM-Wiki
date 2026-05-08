"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Home,
  FileText,
  BookOpen,
  MessageSquare,
  Settings,
  Database,
  Network,
  Tags,
} from "lucide-react";
import { cn } from "@/lib/utils";

const navItems = [
  { href: "/", label: "概览", icon: Home },
  { href: "/sources", label: "资料", icon: Database },
  { href: "/wiki", label: "Wiki", icon: BookOpen },
  { href: "/graph", label: "图谱", icon: Network },
  { href: "/tags", label: "标签", icon: Tags },
  { href: "/chat", label: "对话", icon: MessageSquare },
  { href: "/settings", label: "设置", icon: Settings },
];

export function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="w-52 border-r bg-muted/40 flex flex-col sticky top-0 h-screen shrink-0">
      <div className="p-4 border-b">
        <Link href="/" className="flex items-center gap-2.5 font-semibold text-lg">
          <FileText className="h-5 w-5" />
          <span>LLM Wiki</span>
        </Link>
      </div>
      <nav className="flex-1 p-3 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                isActive
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </Link>
          );
        })}
      </nav>
      <div className="p-4 border-t text-xs text-muted-foreground">
        <p>用 Obsidian 打开此目录</p>
        <p>以查看图谱和连接</p>
      </div>
    </aside>
  );
}
