import {useTranslation} from 'react-i18next';
import {useLayoutEffect, useId, useRef, useState} from 'react';
import {ChevronDown, Ellipsis} from 'lucide-react';
import {useAnchoredPopover} from '../../components/ui/use-anchored-popover';
import {Button} from '../../components/ui/Button';
import styles from './Sessions.module.css';

export function ComposerMoreMenu({onCollapse}: {onCollapse:()=>void}) {
  const {t} = useTranslation();
  const [open, setOpen] = useState(false);
  const id = useId(), menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const item = useRef<HTMLButtonElement>(null);
  useAnchoredPopover(open, setOpen, trigger, menu, 'start', 140);
  useLayoutEffect(() => {
    if (open) item.current?.focus({preventScroll:true});
  }, [open]);

  const close = () => { setOpen(false); trigger.current?.focus({preventScroll: true}); };
  return <div className={styles.moreActions}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (open && event.key === 'Escape') { event.preventDefault(); close(); }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault(); setOpen(true);
        if (open) item.current?.focus({preventScroll:true});
      }
    }}>
    <button ref={trigger} type="button" className={styles.collapse} aria-label={t("sessions:moreActions")} aria-haspopup="menu"
      aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>
      <Ellipsis size={19} aria-hidden="true"/>
    </button>
    {open && <div ref={menu} popover="manual" id={id} role="menu" aria-label={t("sessions:moreActions")} className={styles.moreMenu}>
      <Button ref={item} role="menuitem" variant="ghost" icon={<ChevronDown size={16}/>}
        onClick={onCollapse}>{t('sessions:collapseComposer')}</Button>
    </div>}
  </div>;
}
