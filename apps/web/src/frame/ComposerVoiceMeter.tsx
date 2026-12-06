import {useLayoutEffect, useRef, type RefObject} from 'react';
import {useTranslation} from 'react-i18next';
import styles from '../features/sessions/Sessions.module.css';

/** Suggestions belong to the story's scroll container; the meter stays with the platform Composer. */
export function ComposerVoiceMeter({started, amplitude, hint}: {started: number; amplitude:RefObject<number>; hint:'listening'|'armed'|'finishing'}) {
  const {t} = useTranslation('sessions');
  const meter = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = meter.current!;
    const overlay = element.parentElement!;
    const stage = overlay.closest('.stage-main')!;
    const clock = element.querySelector('time')!;
    const bars = Array.from(element.querySelectorAll('i'));
    const history = bars.map(() => 0);
    const paint = () => {
      const top = overlay.getBoundingClientRect().top;
      const stageTop = stage.getBoundingClientRect().top;
      let offset = 0;
      for (const group of stage.querySelectorAll('.sr-action-suggestions, .sr-story-latest')) {
        const rect = group.getBoundingClientRect();
        if (rect.height && rect.bottom > stageTop && rect.top < top)
          offset = Math.max(offset, top - Math.max(rect.top,stageTop + element.offsetHeight + 6));
      }
      element.style.bottom = 'calc(100% + ' + (offset + 6) + 'px)';
      const seconds = Math.floor((Date.now() - started) / 1000);
      clock.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
      history.shift();
      history.push(amplitude.current);
      bars.forEach((bar, i) => { bar.style.height = (3 + 15 * history[i]!) + 'px'; });
    };
    paint();
    const interval = window.setInterval(paint, 120);
    return () => window.clearInterval(interval);
  }, [started, amplitude]);
  return <div className={styles.voiceMeter} ref={meter}>
    <strong role="status">{t({listening:'voiceTapStop',armed:'voiceReleaseSend',finishing:'voiceFinishing'}[hint])}</strong>
    <span aria-hidden="true">{Array.from({length:40}, (_, i) => <i key={i}/>)}</span><time aria-hidden="true">0:00</time>
  </div>;
}
