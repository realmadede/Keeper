import {
  Button,
  SearchField,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
} from "glisse";
import {
  Bell,
  Home,
  PieChart,
  Plus,
  ShieldCheck,
  ShoppingBag,
  User,
  Users,
} from "lucide-react";
import { getInitials } from "../lib/format";
import type { ActiveTab, Household, Profile } from "../types";
import { KeeperLogo } from "./KeeperLogo";

interface WebSidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenAdd: () => void;
  onOpenInbox: () => void;
  onOpenVerify: () => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  household: Household;
  profile: Profile;
  memberCount: number;
  transactionCount: number;
  pendingCount: number;
  unreadCount: number;
  isOffline: boolean;
  realtimeConnected: boolean;
}

const NAV_ITEMS: Array<{
  value: ActiveTab;
  label: string;
  Icon: typeof Home;
}> = [
  { value: "overview", label: "Home", Icon: Home },
  { value: "ledger", label: "Ledger", Icon: ShoppingBag },
  { value: "budget", label: "Budget", Icon: PieChart },
  { value: "household", label: "House", Icon: Users },
  { value: "account", label: "Account", Icon: User },
];

export function WebSidebar({
  activeTab,
  onSelectTab,
  onOpenAdd,
  onOpenInbox,
  onOpenVerify,
  searchQuery,
  onSearchChange,
  household,
  profile,
  memberCount,
  transactionCount,
  pendingCount,
  unreadCount,
  isOffline,
  realtimeConnected,
}: WebSidebarProps) {
  const { state, isMobile, setOpenMobile } = useSidebar();
  const isCollapsed = state === "collapsed" && !isMobile;

  const navigate = (tab: ActiveTab) => {
    onSelectTab(tab);
    if (isMobile) setOpenMobile(false);
  };

  return (
    <Sidebar
      collapsible="icon"
      value={activeTab}
      onValueChange={(v) => navigate(v as ActiveTab)}
      className="keeper-web-sidebar"
    >
      <SidebarHeader className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <KeeperLogo size={30} className="shrink-0" />
            {!isCollapsed && (
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-semibold tracking-tight text-[#1C1C1E]">
                    Keeper
                  </span>
                  <span className="rounded-md bg-stone-900/[0.06] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#52525B]">
                    Web
                  </span>
                </div>
                <p className="truncate text-[11px] text-[#52525B]">{household.name}</p>
              </div>
            )}
          </div>
          <SidebarTrigger aria-label="Toggle sidebar" />
        </div>

        {!isCollapsed && (
          <SearchField
            size="md"
            placeholder="Search ledger..."
            value={searchQuery}
            onValueChange={(val) => {
              onSearchChange(val);
              if (val.trim() && activeTab !== "ledger") {
                onSelectTab("ledger");
              }
            }}
          />
        )}
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Workspace</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {NAV_ITEMS.map(({ value, label, Icon }) => {
                const badge =
                  value === "ledger" && transactionCount > 0
                    ? transactionCount
                    : value === "budget" && pendingCount > 0
                      ? pendingCount
                      : value === "household" && memberCount > 0
                        ? memberCount
                        : null;

                return (
                  <SidebarMenuItem key={value}>
                    <SidebarMenuButton
                      value={value}
                      isActive={activeTab === value}
                      tooltip={label}
                      onClick={() => navigate(value)}
                    >
                      <Icon className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                      <span>{label}</span>
                    </SidebarMenuButton>
                    {badge !== null && !isCollapsed && (
                      <SidebarMenuBadge>{badge}</SidebarMenuBadge>
                    )}
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarSeparator />

        <SidebarGroup>
          <SidebarGroupLabel>Quick actions</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip="Record entry"
                  onClick={() => {
                    onOpenAdd();
                    if (isMobile) setOpenMobile(false);
                  }}
                >
                  <Plus className="h-4 w-4 shrink-0 text-[#8F703F]" strokeWidth={2.1} />
                  <span>Record entry</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip="Notifications"
                  onClick={() => {
                    onOpenInbox();
                    if (isMobile) setOpenMobile(false);
                  }}
                >
                  <Bell className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                  <span>Notifications</span>
                </SidebarMenuButton>
                {unreadCount > 0 && !isCollapsed && (
                  <SidebarMenuBadge>{unreadCount > 9 ? "9+" : unreadCount}</SidebarMenuBadge>
                )}
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip="Verify PDF statement"
                  onClick={() => {
                    onOpenVerify();
                    if (isMobile) setOpenMobile(false);
                  }}
                >
                  <ShieldCheck className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                  <span>Verify statement</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="space-y-2">
        {!isCollapsed && (
          <Button
            variant="filled"
            size="md"
            icon={<Plus className="h-3.5 w-3.5" />}
            onClick={onOpenAdd}
            className="w-full"
          >
            Record entry
          </Button>
        )}
        <button
          type="button"
          onClick={() => navigate("account")}
          className="flex w-full items-center gap-2.5 rounded-xl px-1.5 py-1.5 text-left transition-colors hover:bg-stone-900/[0.05] cursor-pointer"
        >
          <div
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white"
            style={{ backgroundColor: profile.avatar_color }}
          >
            {getInitials(profile.full_name)}
          </div>
          {!isCollapsed && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-[#1C1C1E]">{profile.full_name}</div>
              <div className="flex items-center gap-1 text-[10px] text-[#52525B]">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isOffline
                      ? "bg-amber-500"
                      : realtimeConnected
                        ? "bg-emerald-600"
                        : "bg-stone-400"
                  }`}
                />
                <span className="truncate">
                  {isOffline ? "Offline" : realtimeConnected ? "Live synced" : "Connected"}
                </span>
              </div>
            </div>
          )}
        </button>
      </SidebarFooter>
    </Sidebar>
  );
}
