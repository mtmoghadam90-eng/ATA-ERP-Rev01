import { useState } from 'react';
import { SIDEBAR_APP_MODULES } from '../appModules';
import { MODULE_ICONS } from './moduleIcons';
import BrandMark from './BrandMark';
import Avatar from './Avatar';
import { User } from '../types';
import { screenPermitted } from '../utils/permissions';
import { isPlainLeftClick, viewHref } from '../utils/appLinks';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  /**
   * Everything on this user's plate — open tasks plus open referrals, added up
   * in `useSidebarBadges` and not here. The header's inbox icon draws the same
   * figure, and two additions of the same two numbers is how they come to
   * disagree the day one of them changes.
   */
  workCount: number;
  lowStockCount: number;
  userRole?: 'admin' | 'user';
  changeRole?: (role: 'admin' | 'user') => void;
  currentUser?: User | null;
  onLogout?: () => void;
  sidebarModuleOrder?: string[];
  isOpen?: boolean;
  setIsOpen?: (open: boolean) => void;
  logoUrl?: string;
}

export default function Sidebar({ 
  activeTab, 
  setActiveTab, 
  workCount, 
  lowStockCount, 
  userRole, 
  changeRole, 
  currentUser, 
  onLogout, 
  sidebarModuleOrder,
  isOpen: propIsOpen,
  setIsOpen: propSetIsOpen,
  logoUrl
}: SidebarProps) {
  const [internalIsOpen, setInternalIsOpen] = useState(true);
  const isOpen = propIsOpen !== undefined ? propIsOpen : internalIsOpen;
  const setIsOpen = propSetIsOpen !== undefined ? propSetIsOpen : setInternalIsOpen;

  /*
   * Built from the one catalogue, with only the badges added here — those are
   * live counts and belong to the sidebar, while the list of modules belongs to
   * everything that has to agree about it.
   */
  const BADGES: Record<string, { badge: string | null; badgeColor: string }> = {
    /*
     * One badge, because there is one module.
     *
     * «کارتابل ارجاعات» was a module of its own with its own count; both are
     * tabs of «وظایف و پیگیری» now, so the number has to be both — a badge
     * that counted only half of what is waiting would say the work had gone
     * away when a referral arrived. `openWork` is that sum, made once.
     */
    tasks: {
      badge: workCount > 0 ? String(workCount) : null,
      badgeColor: 'bg-sky-500 text-white',
    },
  };

  const menuItems = SIDEBAR_APP_MODULES.map((module) => ({
    id: module.id,
    name: module.name,
    icon: MODULE_ICONS[module.id],
    badge: BADGES[module.id]?.badge ?? null,
    badgeColor: BADGES[module.id]?.badgeColor,
  }));

  // Sort menu items based on custom order if configured
  const orderedMenuItems = [...menuItems];
  if (sidebarModuleOrder && sidebarModuleOrder.length > 0) {
    orderedMenuItems.sort((a, b) => {
      const idxA = sidebarModuleOrder.indexOf(a.id);
      const idxB = sidebarModuleOrder.indexOf(b.id);
      const posA = idxA === -1 ? 999 : idxA;
      const posB = idxB === -1 ? 999 : idxB;
      return posA - posB;
    });
  }

  // Filter menu items dynamically according to the logged-in user's active permissions
  const allowedMenuItems = orderedMenuItems.filter(item => {
    if (!currentUser) return true;
    // Some screens (after-sales, supplier inquiries) have no flag of their
    // own and defer to another module's — see SCREEN_PERMISSION_ALIAS.
    return screenPermitted(currentUser, item.id);
  });

  return (
    <>
      {/* Sidebar container */}
      <div className={`
        relative inset-y-0 right-0 z-40 bg-slate-900 text-slate-100 flex flex-col h-screen border-l border-slate-800
        transition-all duration-300 ease-in-out shadow-2xl flex-shrink-0
        ${isOpen ? 'w-64' : 'w-0 lg:w-20'}
        overflow-hidden
      `}>
        {/* Brand Header */}
        <div className={`p-4 border-b border-slate-800 flex ${isOpen ? 'justify-start' : 'justify-center'} items-center bg-slate-950 transition-all duration-300`}>
          <div className="flex items-center gap-3">
            <div className="p-1.5 bg-slate-800 border border-slate-700 rounded-lg text-sky-400 flex items-center justify-center shadow-lg shadow-slate-950/50 flex-shrink-0 w-10 h-10 overflow-hidden">
              <BrandMark logoUrl={logoUrl} size={24} />
            </div>
            {isOpen && (
              <div className="flex flex-col overflow-hidden">
                <span className="font-bold text-sm text-slate-100 leading-tight whitespace-nowrap">ابزار تامین ارشیا</span>
                <span className="text-[9px] text-sky-400 mt-0.5 tracking-wider font-mono">ERP SYSTEM v2.5</span>
              </div>
            )}
          </div>
        </div>

        {/* User profile brief */}
        {currentUser && (
          <div className="px-4 py-4 border-b border-slate-800 bg-slate-900/50 flex flex-col gap-2">
            <div className={`flex items-center ${isOpen ? 'gap-3' : 'justify-center'}`}>
              {/*
                * The signed-in account's picture, where its initials disc was.
                *
                * That disc drew `fullName.substring(0, 2)` — the first two
                * letters of the *first* word, so «محمد رضایی» read «مح» rather
                * than «مر». `initialsOf` takes one letter from each end of the
                * name, which is what initials are. The fallback is drawn on the
                * person's own colour so it looks like the photograph it stands
                * in for, rather than changing the shape of this corner the day
                * somebody uploads one.
                */}
              <Avatar
                size="md"
                name={currentUser.fullName}
                url={currentUser.avatarUrl}
                className="border-2 border-sky-500/50 flex-shrink-0 shadow-inner"
              />
              {isOpen && (
                <div className="flex flex-col overflow-hidden">
                  <span className="text-xs font-semibold text-slate-200 truncate">{currentUser.fullName}</span>
                  <span className="text-[10px] text-slate-400 truncate">
                    سمت: {currentUser.position || (currentUser.role === 'admin' ? 'مدیر سیستم / فنی' : 'کارشناس')}
                  </span>
                </div>
              )}
            </div>
            {/* Logout Button */}
            {onLogout && isOpen && (
              <button
                onClick={onLogout}
                className="mt-1 text-center text-[10px] font-bold text-rose-400 hover:text-rose-300 py-1 border border-rose-500/20 hover:border-rose-500/40 rounded transition bg-rose-500/5 whitespace-nowrap overflow-hidden"
              >
                خروج از حساب کاربری
              </button>
            )}
          </div>
        )}

        {/* Navigation items */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {allowedMenuItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              /*
               * A link, not a button: a button has no address, so a right-click
               * offered no «باز کردن در زبانه جدید» and ctrl-click did nothing
               * different. An ordinary click still switches the screen in place;
               * a modified or middle click is left to the browser (`appLinks.ts`).
               */
              <a
                key={item.id}
                href={viewHref(item.id)}
                data-nav-link={item.id}
                /*
                 * The name of the icon, when the icon is all there is.
                 *
                 * There was a styled tooltip here and nobody ever saw it: the
                 * sidebar is `overflow-hidden` for the width animation and the
                 * nav is `overflow-y-auto`, so a bubble positioned beside the
                 * button was clipped by both — and a CSS-only tooltip cannot
                 * escape a scrolling ancestor without being positioned from
                 * script. The browser's own tooltip is not clipped by anything,
                 * which is the whole reason to prefer it here.
                 */
                title={isOpen ? undefined : item.name}
                onClick={(e) => {
                  if (!isPlainLeftClick(e)) return;
                  e.preventDefault();
                  setActiveTab(item.id);
                  if (window.innerWidth < 1024) setIsOpen(false); // Auto close on mobile click
                }}
                className={`
                  w-full flex items-center ${isOpen ? 'gap-3 px-3 justify-start' : 'justify-center'} py-3 rounded-lg text-sm font-medium transition-all duration-200
                  ${isActive 
                    ? 'bg-sky-500 text-white shadow-lg shadow-sky-500/10' 
                    : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                  }
                  group relative
                `}
              >
                <Icon size={18} className={`flex-shrink-0 ${isActive ? 'text-white' : 'text-slate-400 group-hover:text-slate-200'}`} />
                
                {/* Text showing depending on sidebar state */}
                {isOpen && <span className="truncate flex-1 text-right">{item.name}</span>}

                {/* Badges/Alerts */}
                {item.badge && (
                  isOpen ? (
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold leading-none ${item.badgeColor}`}>
                      {item.badge}
                    </span>
                  ) : (
                    /* Collapsed, the count has nowhere to sit, so it becomes a
                       dot on the icon — the point of a badge is that something
                       is waiting, and that survives the sidebar being narrow. */
                    <span className={`absolute top-1.5 left-1.5 w-2 h-2 rounded-full ${item.badgeColor}`} />
                  )
                )}
              </a>
            );
          })}
        </nav>

        {/* Sidebar Footer */}
        {isOpen && (
          <div className="p-4 border-t border-slate-800 bg-slate-950 text-[10px] text-slate-500 text-center flex flex-col gap-1">
            <span>طراحی شده برای صنعت ابزاردقیق</span>
            <span>شرکت ابزار تامین ارشیا © 2026</span>
          </div>
        )}
      </div>
    </>
  );
}
