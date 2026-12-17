import {initializeReadingStyle} from './styles/reading-style';
import '../../../packages/sr-sdk/src/markdown/default.css';
import React from 'react';
import {I18nextProvider} from 'react-i18next';
import {i18n} from './i18n/instance.ts';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter,RouterProvider } from 'react-router-dom';
import App from './app/App';
import './styles/reset.css';
import './styles/tokens.css';
import {refreshThemes} from './styles/load-themes';
import {initializeTheme} from './styles/theme';
import './styles/globals.css';

initializeTheme();
void refreshThemes();
initializeReadingStyle();

const router=createBrowserRouter([{path:"*",element:<App/>}]);
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <I18nextProvider i18n={i18n}>
      <RouterProvider router={router}/>
    </I18nextProvider>
  </React.StrictMode>
);

import './styles/business.css';

import './styles/components.css';
