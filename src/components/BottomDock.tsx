import { TabBar } from "glisse";
import { Home, PieChart, Plus, ReceiptText, Users } from "lucide-react";
import type { ActiveTab } from "../types";

interface BottomDockProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenAdd: () => void;
}

export function BottomDock({ activeTab, onSelectTab, onOpenAdd }: BottomDockProps) {
  const dockValue = activeTab === "account" ? "overview" : activeTab;

  return (
    <nav
      aria-label="Primary navigation"
      data-theme="dark"
      className="keeper-dock fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-40 flex max-w-[calc(100vw-0.75rem)] -translate-x-1/2 items-center gap-2.5"
    >
      {/* iOS-style Glisse Liquid Glass 4-Tab Bar */}
      <TabBar
        className="keeper-tab-bar shadow-[0_14px_34px_rgba(15,23,42,0.3)]"
        value={dockValue}
        onValueChange={(value) => onSelectTab(value as ActiveTab)}
        items={[
          {
            value: "overview",
            label: "Home",
            icon: <Home className="h-[18px] w-[18px]" strokeWidth={1.8} />,
          },
          {
            value: "ledger",
            label: "Activity",
            icon: <ReceiptText className="h-[18px] w-[18px]" strokeWidth={1.8} />,
          },
          {
            value: "budget",
            label: "Plan",
            icon: <PieChart className="h-[18px] w-[18px]" strokeWidth={1.8} />,
          },
          {
            value: "household",
            label: "House",
            icon: <Users className="h-[18px] w-[18px]" strokeWidth={1.8} />,
          },
        ]}
      />

      {/* Detached circular Quick-Add Brass FAB */}
      <button
        type="button"
        aria-label="Record contribution or expense"
        onClick={onOpenAdd}
        className="flex h-[54px] w-[54px] shrink-0 items-center justify-center rounded-full border border-white/20 bg-[#BFA377] text-white shadow-[0_12px_28px_rgba(28,28,30,0.28)] transition-[transform,background-color] duration-100 hover:bg-[#AF9367] active:scale-95 cursor-pointer select-none"
      >
        <Plus className="h-5 w-5 text-white" strokeWidth={2.25} />
      </button>
    </nav>
  );
}
