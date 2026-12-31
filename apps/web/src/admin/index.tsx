import { ArchiveRestore, BadgePercent, BarChart3, BookUser, Boxes, ChevronsLeft, ChevronsRight, ClipboardList, FileUp, LayoutDashboard, Lock, LogOut, Menu as MenuIcon, Monitor, Package, ReceiptText, ScrollText, Settings as Cog, ShoppingCart, Truck, Undo2, UserCog, Users, UsersRound, Wallet, WifiOff, X, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { AccountDialog } from '../auth/account.tsx';
import { api } from '../lib/api.ts';
import { useCan, useMe, useSession } from '../lib/session.tsx';
import { TrialNotice } from '../auth/pages.tsx';
import { ReceiptPage } from '../till/Receipts.tsx';
import { Guard, Notice, cx, toast } from '../ui/kit.tsx';
import { usePref } from './common.tsx';
import { NewProduct } from './create.tsx';
import { Dashboard } from './dashboard.tsx';
import { GeneratePage } from './generator.tsx';
import { ImportWizard, Imports } from './imports.tsx';
import { ItemPage } from './item.tsx';
import { KhataPage } from './khata.tsx';
import { Labels } from './labels.tsx';
import { Lists } from './lists.tsx';
import { Expenses, Offers, Registers } from './money.tsx';
import { CustomerPage, Customers, StaffPage } from './people.tsx';
import { PcsPage } from './pcs.tsx';
import { ProductPage } from './product.tsx';
import { Products } from './products.tsx';
import { OrderPage, Purchasing } from './purchasing.tsx';
import { ReportIndex, ReportPage, ReportView } from './reports.tsx';
import { Sales } from './sales.tsx';
import { SettingsPage } from './settings.tsx';
import { CountPage, StockPage } from './stock.tsx';
import { AuditPage, BackupsPage } from './system.tsx';

type Can = Parameters<ReturnType<typeof useCan>>[0];
const NAV: [string, [string, string, LucideIcon, Can | null][]][] = [
  ['', [['', 'Dashboard', LayoutDashboard, null]]],
  ['Catalog', [['products', 'Products', Package, 'catalog.edit'], ['imports', 'Imports', FileUp, 'import'], ['offers', 'Offers', BadgePercent, 'catalog.edit']]],
  ['Inventory', [['stock', 'Stock', Boxes, 'stock.adjust'], ['purchasing', 'Purchasing', Truck, 'purchasing']]],
  ['Selling', [['sales', 'Sales', ReceiptText, 'reports'], ['returns', 'Returns', Undo2, 'reports'], ['customers', 'Customers', UsersRound, 'customer.manage'], ['khata', 'Khata', BookUser, 'credit.manage']]],
  ['Money', [['registers', 'Registers', ClipboardList, 'shift.any'], ['expenses', 'Expenses', Wallet, 'expenses'], ['reports', 'Reports', BarChart3, 'reports']]],
  ['Administration', [['staff', 'Staff', Users, 'staff'], ['audit', 'Audit', ScrollText, 'audit'], ['backups', 'Backups', ArchiveRestore, 'backup'], ['pcs', 'Windows PCs', Monitor, 'settings'], ['settings', 'Settings', Cog, 'settings']]],
];

export default function Admin() {
  const me = useMe(); const { online, setMe } = useSession(); const can = useCan(); const nav = useNavigate(); const at = useLocation(); const [slim, setSlim] = usePref('nav.slim', false); const [drawer, setDrawer] = useState(false); const [account, setAccount] = useState(false);
  const [slow, setSlow] = useState(false); useEffect(() => { if (online) { setSlow(false); return; } const x = setTimeout(() => setSlow(true), 1500); return () => clearTimeout(x); }, [online]);
  useEffect(() => { setDrawer(false); document.querySelector('nav a[aria-current=page]')?.scrollIntoView({ block: 'nearest' }); }, [at.pathname]); useEffect(() => { if (!drawer) return; const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawer(false); }; document.addEventListener('keydown', esc); return () => document.removeEventListener('keydown', esc); }, [drawer]);
  const lock = () => void api.post('/auth/lock').then((m) => setMe(m as never), (e: Error) => toast(e.message, 'bad')); const leave = () => void api.post('/auth/logout').then(() => setMe(null), (e: Error) => toast(e.message, 'bad'));
  const links = (thin: boolean) => NAV.map(([group, items]) => { const list = items.filter((x) => !x[3] || can(x[3])); return list.length ? <div key={group} className="py-1">{group && !thin && <p className="px-3 pt-1 pb-0.5 text-[0.8rem] text-[#a9bab5]">{group}</p>}{thin && group && <div className="mx-3 my-1 border-t border-white/15" />}<ul>{list.map(([to, label, Icon]) => <li key={to}><NavLink end={!to} to={`/admin${to && `/${to}`}`} title={thin ? label : undefined} aria-label={thin ? label : undefined} className={({ isActive }) => cx('mx-2 flex min-h-11 items-center gap-3 rounded-md px-3 lg:min-h-9', thin && 'justify-center px-0', isActive ? 'bg-white font-medium text-ink' : 'text-[#dbe5e2] hover:bg-white/10')}><Icon size={19} aria-hidden className="flex-none" />{!thin && label}</NavLink></li>)}</ul></div> : null; });
  const foot = (thin: boolean) => { const b = (icon: ReactNode, label: string, run: () => void) => <button type="button" title={thin ? label : undefined} aria-label={thin ? label : undefined} className={cx('mx-2 flex min-h-11 items-center gap-3 rounded-md px-3 text-[#dbe5e2] hover:bg-white/10 lg:min-h-10', thin && 'justify-center px-0')} onClick={run}>{icon}{!thin && <span className="truncate">{label}</span>}</button>; const mini = (icon: ReactNode, label: string, run: () => void) => <button type="button" title={label} aria-label={label} className="grid size-11 flex-none place-items-center rounded-md text-[#dbe5e2] hover:bg-white/10 lg:size-10" onClick={run}>{icon}</button>; const person = b(<UserCog size={19} aria-hidden className="flex-none" />, me.user.name, () => setAccount(true)); const end = <>{mini(<Lock size={19} aria-hidden />, 'Lock', lock)}{mini(<LogOut size={19} aria-hidden />, 'Sign out', leave)}</>; return <div className="flex flex-none flex-col border-t border-white/15 py-1.5">{b(<ShoppingCart size={19} aria-hidden />, 'Open the till', () => void nav('/cashier'))}{thin ? <>{person}<div className="flex flex-col items-center">{end}</div></> : <div className="flex items-center pr-2 [&>button:first-child]:mr-0 [&>button:first-child]:min-w-0 [&>button:first-child]:flex-1 [&>button:first-child]:gap-2">{person}{end}</div>}</div>; };
  return (
    <div className="flex h-dvh">
      <a href="#content" className="absolute -top-20 left-2 z-50 rounded bg-white px-3 py-2 focus:top-2">Skip to content</a>
      <nav aria-label="Back office" className={cx('hidden flex-none flex-col bg-ink text-white lg:flex', slim ? 'w-16' : 'w-60')}>
        <div className={cx('flex min-h-14 items-center gap-2 px-3', slim && 'justify-center')}>{!slim && <Link to="/admin" className="min-w-0 flex-1 truncate font-semibold">{me.config.store.name}</Link>}<button type="button" aria-label={slim ? 'Widen the menu' : 'Narrow the menu'} className="grid size-10 place-items-center rounded-md hover:bg-white/10" onClick={() => setSlim(!slim)}>{slim ? <ChevronsRight size={19} aria-hidden /> : <ChevronsLeft size={19} aria-hidden />}</button></div>
        <div className="min-h-0 flex-1 overflow-y-auto">{links(slim)}</div>{foot(slim)}
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex flex-none items-center gap-2 bg-ink px-2 py-1 text-white lg:hidden"><button type="button" aria-label="Menu" aria-expanded={drawer} className="grid size-11 place-items-center rounded-md hover:bg-white/10" onClick={() => setDrawer(true)}><MenuIcon size={22} aria-hidden /></button><Link to="/admin" className="min-w-0 flex-1 truncate font-semibold">{me.config.store.name}</Link><button type="button" aria-label="Lock" className="grid size-11 place-items-center rounded-md hover:bg-white/10" onClick={lock}><Lock size={19} aria-hidden /></button></header>
        {me.temporary && <TrialNotice className="rounded-none border-x-0 border-t-0" />}
        {me.pendingTax && <Notice tone="warn" className="rounded-none border-x-0 border-t-0">Sales are off until you choose how this store handles tax. <Link className="linkish" to="/admin/settings?tab=tax">Choose now</Link></Notice>}
        {slow && !online && <Notice tone="bad" className="rounded-none border-x-0 border-t-0" title="No connection to the store server"><span className="inline-flex items-center gap-2"><WifiOff size={17} aria-hidden />What you see may be out of date. Changes cannot be saved until it returns; what you typed stays here.</span></Notice>}
        <div id="content" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
          <Guard at={at.pathname + at.search}><Routes>
            <Route index element={<Dashboard />} />
            <Route path="products" element={<Products />} /><Route path="products/new" element={<NewProduct />} /><Route path="products/:id" element={<ProductPage />} /><Route path="products/:id/generate" element={<GeneratePage />} /><Route path="items/:id" element={<ItemPage />} /><Route path="labels" element={<Labels />} /><Route path="lists" element={<Lists />} />
            <Route path="imports" element={<Imports />} /><Route path="imports/new" element={<ImportWizard />} /><Route path="offers" element={<Offers />} />
            <Route path="stock" element={<StockPage />} /><Route path="stock/counts/:id" element={<CountPage />} /><Route path="purchasing" element={<Purchasing />} /><Route path="purchasing/:id" element={<OrderPage />} />
            <Route path="sales" element={<Sales />} /><Route path="sales/:id" element={<ReceiptPage base="/admin/sales" canReturn={false} />} /><Route path="returns" element={<ReportView name="returns" title="Returns" sub="Returns and exchanges are taken at the till, from the original receipt." />} /><Route path="customers" element={<Customers />} /><Route path="customers/:id" element={<CustomerPage />} /><Route path="khata" element={<KhataPage />} />
            <Route path="registers" element={<Registers />} /><Route path="expenses" element={<Expenses />} /><Route path="reports" element={<ReportIndex />} /><Route path="reports/:name" element={<ReportPage />} />
            <Route path="staff" element={<StaffPage />} /><Route path="audit" element={<AuditPage />} /><Route path="backups" element={<BackupsPage />} /><Route path="pcs" element={<PcsPage />} /><Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes></Guard>
        </div>
      </div>
      {drawer && <div className="fixed inset-0 z-40 lg:hidden"><button type="button" aria-label="Close menu" className="absolute inset-0 bg-black/45" onClick={() => setDrawer(false)} /><nav aria-label="Back office" className="absolute inset-y-0 left-0 flex w-72 flex-col bg-ink text-white"><div className="flex min-h-14 items-center px-3"><span className="min-w-0 flex-1 truncate font-semibold">{me.config.store.name}</span><button type="button" aria-label="Close menu" autoFocus className="grid size-11 place-items-center rounded-md hover:bg-white/10" onClick={() => setDrawer(false)}><X size={21} aria-hidden /></button></div><div className="min-h-0 flex-1 overflow-y-auto">{links(false)}</div>{foot(false)}</nav></div>}
      {account && <AccountDialog onClose={() => setAccount(false)} />}
    </div>
  );
}
