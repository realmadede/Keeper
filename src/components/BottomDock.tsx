import { Home, PieChart, Plus, ShoppingBag, User, Users } from "lucide-react";
import type { ActiveTab } from "../types";

interface BottomDockProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenAdd: () => void;
}

const NAV_ITEMS: Array<{ value: ActiveTab; label: string; Icon: typeof Home }> = [
  { value: "overview", label: "Home", Icon: Home },
  { value: "ledger", label: "Ledger", Icon: ShoppingBag },
  { value: "budget", label: "Budget", Icon: PieChart },
  { value: "household", label: "House", Icon: Users },
  { value: "account", label: "Account", Icon: User },
];

export function BottomDock({ activeTab, onSelectTab, onOpenAdd }: BottomDockProps) {
  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-40 flex max-w-[calc(100vw-0.75rem)] -translate-x-1/2 items-center gap-2"
    >
      {/* Lightweight frosted-glass dark dock (zero SVG displacement overhead) */}
      <div
        role="tablist"
        aria-label="Main sections"
        className="keeper-glass-dark flex items-center gap-0.5 rounded-full p-1"
      >
        {NAV_ITEMS.map(({ value, label, Icon }) => {
          const active = activeTab === value;
          return (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelectTab(value)}
              className={`flex h-12 min-w-[54px] sm:min-w-[60px] flex-col items-center justify-center gap-0.5 rounded-full px-2 transition-[background-color,color,transform] duration-150 active:scale-95 cursor-pointer select-none ${
                active
                  ? "keeper-glass-pill text-[#E4CCA0]"
                  : "text-white/75 hover:text-white"
              }`}
            >
              <Icon className="h-[17px] w-[17px] shrink-0" strokeWidth={active ? 2 : 1.75} />
              <span className="text-[10px] font-medium leading-none tracking-tight">{label}</span>
            </button>
          );
        })}
      </div>

      {/* Detached circular frosted-glass Quick-Add FAB */}
      <button
        type="button"
        aria-label="Record contribution or expense"
        onClick={onOpenAdd}
        className="keeper-glass-fab flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full text-white transition-transform duration-100 active:scale-95 cursor-pointer select-none"
      >
        <Plus className="h-5 w-5 text-white" strokeWidth={2.25} />
      </button>
    </nav>
  );
}
