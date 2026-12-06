import {Component, type ReactNode} from 'react';
import {ErrorNotice} from './ui';
import {NotificationProvider} from '../components/ui/Notifications';
import {Navigate,Route,Routes} from 'react-router-dom';
import {WorldLibraryPage} from '../features/worlds/WorldLibraryPage';
import {WorldDetailPage} from '../features/worlds/WorldDetailPage';
import {AppShell} from './AppShell';
import {PluginsPage} from '../features/plugins/PluginsPage';
import {ModelsPage} from '../features/models/ModelsPage';
import {SettingsPage} from '../features/settings/SettingsPage';

import {ManagementProvider} from './ManagementData';
import {PresetProvider} from '../features/presets/PresetStore';
import {PresetLibraryPage} from '../features/presets/PresetLibraryPage';
import {SessionDetailPage,SessionListPage} from '../features/sessions/Sessions';
class AppErrorBoundary extends Component<{children: ReactNode}, {failure: {reason: unknown} | null}> {
  state: {failure: {reason: unknown} | null} = {failure: null};
  static getDerivedStateFromError(reason: unknown) { return {failure: {reason}}; }
  render() {
    if (this.state.failure) return <ErrorNotice message={this.state.failure.reason} onRetry={()=>location.reload()}/>;
    return this.props.children;
  }
}

export default function App(){
  return <NotificationProvider><AppErrorBoundary><ManagementProvider><PresetProvider><Routes>
    <Route element={<AppShell/>}>
      <Route path="/" element={<Navigate to="/presets" replace/>}/>
      <Route path="/worlds" element={<WorldLibraryPage/>}/><Route path="/worlds/:worldId" element={<WorldDetailPage/>}/>
      <Route path="/sessions" element={<SessionListPage/>}/><Route path="/sessions/:sessionId" element={<SessionDetailPage/>}/>
      <Route path="/presets/:presetId?" element={<PresetLibraryPage/>}/>
      <Route path="/models/:modelId?" element={<ModelsPage/>}/>
      <Route path="/providers" element={<Navigate to="/models" replace/>}/>
      <Route path="/plugins/:publisher?/:name?" element={<PluginsPage/>}/>
      <Route path="/settings" element={<SettingsPage/>}/>
      <Route path="*" element={<Navigate to="/presets" replace/>}/>
    </Route>
  </Routes></PresetProvider></ManagementProvider></AppErrorBoundary></NotificationProvider>;
}
