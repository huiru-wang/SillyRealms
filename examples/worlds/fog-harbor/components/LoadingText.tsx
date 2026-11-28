import React, { memo, useMemo, type CSSProperties } from 'react';

export type LoadingTextProps = { text: string; className?: string };

const segmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const staggerMs = 60,
  revealMs = 400,
  pauseMs = 200;

/** Full text stays in layout; animations never update text or schedule React renders. */
const styles = `/* Shared waiting text. Only the white glyph layer is masked; no light paints a background. */
.sr-loading-text { position: relative; display: inline-block; max-width: 100%; color: #888; vertical-align: baseline; }
.sr-loading-accessible {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0, 0, 0, 0); clip-path: inset(50%); white-space: nowrap; border: 0;
}
.sr-loading-visual { position: relative; display: block; }
.sr-loading-reveal { display: block; }
.sr-loading-glyph { display: inline-block; white-space: pre; }
.sr-loading-char {
  animation: sr-loading-reveal var(--sr-loading-reveal-duration, 400ms) cubic-bezier(.2, .65, .3, 1) var(--sr-loading-char-delay, 0ms) both;
}
.sr-loading-shine { display: none; }
@supports (mask-image: linear-gradient(90deg, transparent, #000)) or (-webkit-mask-image: linear-gradient(90deg, transparent, #000)) {
  .sr-loading-shine {
    display: block; position: absolute; inset: 0; color: #fff; opacity: 0; pointer-events: none;
    -webkit-mask-image: linear-gradient(90deg, transparent 40%, rgb(0 0 0 / .35) 46%, #000 50%, rgb(0 0 0 / .35) 54%, transparent 60%);
    mask-image: linear-gradient(90deg, transparent 40%, rgb(0 0 0 / .35) 46%, #000 50%, rgb(0 0 0 / .35) 54%, transparent 60%);
    -webkit-mask-size: 300% 100%; mask-size: 300% 100%;
    -webkit-mask-repeat: no-repeat; mask-repeat: no-repeat;
    -webkit-mask-position: 100% 0; mask-position: 100% 0;
    animation: sr-loading-sweep 2s linear var(--sr-loading-shine-delay, 600ms) infinite;
  }
}
@keyframes sr-loading-reveal {
  from { opacity: 0; filter: blur(2px); transform: translateY(.25em); }
  to { opacity: 1; filter: blur(0); transform: translateY(0); }
}
@keyframes sr-loading-sweep {
  /* A 300%-wide mask moves its center from -50% to 150% of the text width. */
  0% { opacity: 1; -webkit-mask-position: 100% 0; mask-position: 100% 0; }
  60%, 100% { opacity: 1; -webkit-mask-position: 0% 0; mask-position: 0% 0; }
}
@media (prefers-reduced-motion: reduce) {
  .sr-loading-char { animation: none; opacity: 1; filter: none; transform: none; }
  .sr-loading-shine { display: none; animation: none; }
}
`;
export default memo(function LoadingText({ text, className }: LoadingTextProps) {
  const characters = useMemo(
    () => (segmenter ? Array.from(segmenter.segment(text), (item) => item.segment) : [text]),
    [text]
  );
  if (!text) return null;
  const shineDelay = Math.max(0, characters.length - 1) * staggerMs + revealMs + pauseMs;
  const glyphs = (reveal: boolean) =>
    characters.map((character, index) =>
      /^(?:\r\n|[\r\n\u2028\u2029])$/u.test(character) ? (
        <br key={index} />
      ) : (
        <span
          key={index}
          className={'sr-loading-glyph' + (reveal ? ' sr-loading-char' : '')}
          style={reveal ? ({ '--sr-loading-char-delay': index * staggerMs + 'ms' } as CSSProperties) : undefined}
        >
          {character}
        </span>
      )
    );
  return (
    <span className={'sr-loading-text' + (className ? ' ' + className : '')}>
      <style>{styles}</style>
      <span className="sr-loading-accessible">{text}</span>
      <span
        key={text}
        className="sr-loading-visual"
        aria-hidden="true"
        style={
          {
            '--sr-loading-shine-delay': shineDelay + 'ms',
            '--sr-loading-reveal-duration': revealMs + 'ms',
          } as CSSProperties
        }
      >
        <span className="sr-loading-reveal">{glyphs(true)}</span>
        <span className="sr-loading-shine">{glyphs(false)}</span>
      </span>
    </span>
  );
});
