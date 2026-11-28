import React from 'react';
import { useSRCharacterSprites, useSRComposerButtons, useSRSession, useSRWorld } from '@sillyrealms/sdk';
export default function Portraits() {
  const { items } = useSRCharacterSprites(),
    session = useSRSession(),
    world = useSRWorld();
  const [visible, setVisible] = React.useState(true);
  useSRComposerButtons([{ label: '立绘', onClick: () => setVisible((v) => !v) }]);
  if (!visible || !session.capabilities.characterSprites) return null;
  const x = {
    left: '18%',
    center: '50%',
    right: '82%',
    top: '50%',
    topleft: '18%',
    topright: '82%',
    truecenter: '50%',
  };
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
      {items.map((i) => (
        <img
          key={i.characterId}
          alt={i.name}
          src={world.assetUrl(i.asset) ?? undefined}
          style={{
            position: 'absolute',
            left: x[i.position],
            top: i.position.startsWith('top') ? '0' : i.position === 'truecenter' ? '50%' : undefined,
            bottom: i.position.startsWith('top') || i.position === 'truecenter' ? undefined : '0',
            transform: i.position === 'truecenter' ? 'translate(-50%,-50%)' : 'translateX(-50%)',
            maxWidth: '30%',
            maxHeight: '54%',
            objectFit: 'contain',
          }}
        />
      ))}
    </div>
  );
}
