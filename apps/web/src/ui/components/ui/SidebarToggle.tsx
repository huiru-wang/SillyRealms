import type { MouseEventHandler } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PanelLeft } from 'lucide-react';
import { IconButton } from './Button.js';

export type SidebarControls = {
  shown: boolean;
  toggle: MouseEventHandler<HTMLButtonElement>;
};

export function SidebarToggle({ className }: { className?: string }) {
  const sidebar = useOutletContext<SidebarControls | null>();
  const { t } = useTranslation('common');
  if (!sidebar) return null;

  return <IconButton className={className} data-sidebar-toggle aria-controls="sr-sidebar" aria-expanded={sidebar.shown}
    aria-label={t(sidebar.shown ? 'collapseSidebar' : 'openNavigation')} onClick={sidebar.toggle}>
    <PanelLeft aria-hidden="true" strokeWidth={1.6} size={19} />
  </IconButton>;
}
