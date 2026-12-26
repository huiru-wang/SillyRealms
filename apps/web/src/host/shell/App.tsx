import {PresetLibraryPage} from '../pages/presets/index.js';
import {Component, type ReactNode} from 'react';
import {ErrorNotice} from '../../ui/app/ui.js';
import {NotificationProvider} from '../../ui/components/ui/Notifications.js';
import {Navigate,Route,Routes} from 'react-router-dom';
import {WorldLibraryPage} from '../pages/worlds/index.js';
import {WorldDetailPage} from '../pages/worlds/index.js';
import {AppShell} from './AppShell.js';
import {PluginsPage} from '../pages/plugins/index.js';
import {ModelsPage} from '../pages/models/index.js';
import {SettingsPage} from '../pages/settings/index.js';

import {ManagementProvider} from '../controls/management/ManagementData.js';
import {SessionPage} from '../pages/session/index.js';
class AppErrorBoundary extends Component<{children: ReactNode}, {failure: {reason: unknown} | null}> {
  state: {failure: {reason: unknown} | null} = {failure: null};
  static getDerivedStateFromError(reason: unknown) { return {failure: {reason}}; }
  render() {
    if (this.state.failure) return <ErrorNotice message={this.state.failure.reason} onRetry={()=>location.reload()}/>;
    return this.props.children;
  }
}

export default function App(){
  return <NotificationProvider><AppErrorBoundary><ManagementProvider><Routes>
    <Route element={<AppShell/>}>
      <Route path="/" element={<Navigate to="/worlds" replace/>}/>
      <Route path="/worlds" element={<WorldLibraryPage/>}/><Route path="/worlds/:worldId" element={<WorldDetailPage/>}/>
      <Route path="/sessions" element={<Navigate to="/worlds" replace/>}/>
      <Route path="/sessions/:sessionId" element={<SessionPage/>}/>
      <Route path="/presets" element={<PresetLibraryPage/>}/>
      <Route path="/models/:modelId?" element={<ModelsPage/>}/>
      <Route path="/providers" element={<Navigate to="/models" replace/>}/>
      <Route path="/plugins" element={<PluginsPage/>}/>
      <Route path="/plugins/:publisher/:name" element={<PluginsPage/>}/>
      <Route path="/settings" element={<SettingsPage/>}/>
      <Route path="*" element={<Navigate to="/worlds" replace/>}/>
    </Route>
  </Routes></ManagementProvider></AppErrorBoundary></NotificationProvider>;
}
