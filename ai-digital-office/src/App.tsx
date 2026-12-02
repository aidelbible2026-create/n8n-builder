import { useEffect } from 'react';
import { useStore } from './state/store';
import { engine } from './state/engine';
import { TopBar } from './components/TopBar';
import { OfficeView } from './components/OfficeView';
import { RightPanel } from './components/RightPanel';
import { BottomBar } from './components/BottomBar';
import { ApprovalModal } from './components/ApprovalModal';
import { StoryOverlay } from './components/StoryOverlay';
import { TabPage } from './components/tabs/TabPage';

export default function App() {
  const tab = useStore((s) => s.tab);
  const toast = useStore((s) => s.toast);
  useEffect(() => { engine.start(); }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => useStore.getState().set({ toast: null }), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <div className="app">
      <TopBar />
      <div className="main">
        <div className="center">
          <OfficeView />
          {tab !== 'monitor' && <TabPage />}
        </div>
        <RightPanel />
      </div>
      <BottomBar />
      <ApprovalModal />
      <StoryOverlay />
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
