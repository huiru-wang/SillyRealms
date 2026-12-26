import {useTranslation} from 'react-i18next';
import {Button} from '../components/ui/Button.js';
import {ErrorNotification} from '../error-notification.js';
import {errorKey} from '../i18n/errors.js';
export function ErrorNotice({message,onRetry}:{message:unknown;onRetry?:(()=>void)|undefined}){
  const {t}=useTranslation('common');
  return <><ErrorNotification message={errorKey(message)}/>{onRetry&&<Button size="compact" onClick={onRetry}>{t('retry')}</Button>}</>;
}
export {Loading} from '../components/ui/Loading.js';
