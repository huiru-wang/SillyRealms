import {themeClass} from '../theme-contract';
import type { ButtonHTMLAttributes } from 'react';

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'aria-pressed'> & { pressed?: boolean };

export function ComposerButton({ pressed, className, onMouseDown, ...props }: Props) {
  return <button {...props} type="button" aria-pressed={pressed}
    className={[themeClass('composer-button'), className].filter(Boolean).join(' ')}
    onMouseDown={event => {
      onMouseDown?.(event);
      const active = event.currentTarget.ownerDocument.activeElement;
      if (event.button === 0 && active instanceof HTMLElement && active.isContentEditable) event.preventDefault();
    }} />;
}
