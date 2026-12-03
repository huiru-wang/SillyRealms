import React from 'react';
import { SR, compileVN, useSRWorld, type VNPlayerElement, type VNScene } from '@sillyrealms/sdk';

type Actions = { onEndedChange?: (ended: boolean) => void; suggestions?: readonly string[]; onAction?: (text: string) => void };
type Props = Actions & ({ xml: string; scene?: never } | { scene: VNScene; xml?: string });
const noSuggestions: readonly string[] = [];

function Player({ scene, xml, suggestions = noSuggestions, onAction, onEndedChange }: Actions & { scene: VNScene; xml?: string }) {
  const mount = React.useRef<HTMLDivElement>(null);
  const element = React.useRef<VNPlayerElement | null>(null);
  const handler = React.useRef(onAction);
  handler.current = onAction;
  const endedHandler = React.useRef(onEndedChange);
  endedHandler.current = onEndedChange;
  const allowInput = Boolean(onAction);

  React.useEffect(() => {
    const player = document.createElement('sr-galgame') as VNPlayerElement;
    function choose(event: Event) { handler.current?.((event as CustomEvent<{text: string}>).detail.text); }
    const ended = (event: Event) => endedHandler.current?.((event as CustomEvent<boolean>).detail);
    player.addEventListener('vn-ended-change', ended);
    player.addEventListener('vn-action', choose);
    mount.current!.append(player);
    player.loadCompiled(scene, { xml });
    element.current = player;
    return () => {
      element.current = null;
      player.removeEventListener('vn-ended-change', ended);
      player.removeEventListener('vn-action', choose);
      player.remove();
    };
  }, [scene, xml]);

  React.useEffect(() => {
    element.current?.setActions(suggestions, allowInput);
  }, [scene, xml, suggestions, allowInput]);

  return <div ref={mount} />;
}

function WorldScene({ xml, ...actions }: Actions & { xml: string }) {
  const world = useSRWorld();
  const result = React.useMemo(() => {
    try {
      return { scene: compileVN({ xml, characters: world.characters, resources: world.resources },
        { resolveAsset: ref => world.assetUrl(ref) }) };
    } catch (reason) {
      return { error: reason instanceof Error ? reason.message : '无法读取视觉小说剧本' };
    }
  }, [world, xml]);
  return result.scene
    ? <Player scene={result.scene} xml={xml} {...actions} />
    : <SR.ErrorNotification message={result.error}/>;
}

export default function VisualNovel({ scene, xml, ...actions }: Props) {
  return scene ? <Player scene={scene} xml={xml} {...actions} /> : <WorldScene xml={xml} {...actions} />;
}
