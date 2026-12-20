import React, { Suspense, lazy } from 'react';

// বাংলা মন্তব্য: Admin Shell sidebar-কে main bundle থেকে আলাদা রাখা — admin scope-এ প্রথমবার
// ঢুকলেই lazy chunk লোড হয়। App.tsx-কে budgetের মধ্যে রাখতে Suspense এখানেই থাকে।
const AdminSidebar = lazy(() =>
  import('./AdminSidebar').then((m) => ({ default: m.AdminSidebar }))
);

interface AdminSidebarSlotProps {
  isOpen: boolean;
  onToggleOpen: () => void;
  activeTab: string;
  onSelectTab: (tab: string) => void;
}

export const AdminSidebarSlot: React.FC<AdminSidebarSlotProps> = (props) => (
  <Suspense fallback={null}>
    <AdminSidebar {...props} />
  </Suspense>
);

export default AdminSidebarSlot;
