import '../../ui/markdown/default.css';
import {I18nextProvider} from 'react-i18next';
import {i18n} from '../../ui/i18n/instance.js';
import {createRoot} from 'react-dom/client';
import {createHashRouter,RouterProvider} from 'react-router-dom';
import App from './App.js';
import {installTooltips} from '../../ui/index.js';
import {AppearanceProvider} from '../controls/appearance/index.js';
import '../../ui/styles/reset.css';
import '../../ui/styles/tokens.css';
import '../../ui/styles/globals.css';
import '../../ui/styles/business.css';
import '../../ui/styles/components.css';

if(!location.hash){
  const args=new URLSearchParams(location.search);
  const page=args.has('sessionId')||args.get('page')==='session'?'sessions':args.get('page')||'worlds';
  const id=args.get('sessionId')||args.get('id');
  const detail=page==='presets'&&id?'?id='+encodeURIComponent(id):id?'/'+id.split('/').map(encodeURIComponent).join('/'):'';
  const search=args.has('sidebar')?'?sidebar='+encodeURIComponent(args.get('sidebar')!):'';
  history.replaceState(null,'','/'+search+'#/'+encodeURIComponent(page)+detail);
}
const router=createHashRouter([{path:'*',element:<App/>}]);
installTooltips();
createRoot(document.getElementById('root')!).render(
  <I18nextProvider i18n={i18n}><AppearanceProvider><RouterProvider router={router}/></AppearanceProvider></I18nextProvider>
);
