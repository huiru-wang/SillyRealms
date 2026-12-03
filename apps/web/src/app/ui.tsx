import {useTranslation} from 'react-i18next';
import {Button} from '../components/ui/Button';
import {ErrorNotification} from '../../../../packages/sr-sdk/src/error-notification';
import {errorKey} from '../i18n/errors.ts';
export function ErrorNotice({message,onRetry}:{message:unknown;onRetry?:()=>void}){
  const {t}=useTranslation('common');
  return <><ErrorNotification message={errorKey(message)}/>{onRetry&&<Button size="compact" onClick={onRetry}>{t('retry')}</Button>}</>;
}
export {Loading} from '../components/ui/Loading';
