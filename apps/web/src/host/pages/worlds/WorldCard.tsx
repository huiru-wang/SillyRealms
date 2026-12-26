import {useTranslation} from 'react-i18next';
import {MessageCircle} from 'lucide-react';
import type {WorldListItem} from './api/worlds.js';
import styles from './WorldLibraryPage.module.css';
import {useManagement} from '../../controls/management/ManagementData.js';
import {WorldCover} from './WorldCover.js';
import {WorldUpdateDot} from './WorldPublication.js';
import {useResource} from '../../controls/management/data.js';
import {hasWorldUpdate} from './versions.js';
import type {WorldVersionsView} from './api/worlds.js';
export function WorldCard({world,onClick}:{world:WorldListItem;onClick:()=>void}){
  const {t} = useTranslation('worlds');
  const {coverMosaicDensity}=useManagement();
  const tags=world.tags.join(' · ');
  const {value}=useResource<WorldVersionsView>(world.publication.update_url?'/worlds/'+encodeURIComponent(world.id)+'/versions':null,world.revision);
  const updated=value&&hasWorldUpdate(value);
  return <button className={styles.card+' sr-world-card'} type="button" onClick={onClick} aria-label={t('worlds:viewWorld',{name:world.name})+(updated?' · '+t('publication.updateAvailable',{version:value.latestVersion}):'')}>
    <WorldCover key={world.id+world.revision} className={styles.cover} source={world.cover} worldId={world.id} mosaicEnabled={world.coverMosaicEnabled} density={coverMosaicDensity}/>
    <span className={styles.cardScrim} aria-hidden="true"/>
    <span className={styles.cardText}>
      <span className={styles.cardIdentity}><strong className={styles.cardTitle} title={world.name}>{world.name}</strong>{updated&&<WorldUpdateDot version={value.latestVersion!}/>}</span>
      {tags&&<span className={styles.cardGenre} title={tags}>{tags}</span>}
      <span className={styles.cardCount}><MessageCircle size={14} strokeWidth={1.8} aria-hidden="true"/>{t('worlds:sessionCount',{count:world.sessionCount})}</span>
    </span>
  </button>;
}
